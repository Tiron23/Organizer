// Supabase Edge Function "ligainsider-ausfaelle"
// Liest einmal am Tag die Seite "Verletzungen & Sperren" von ligainsider.de (alle Bundesliga-Vereine),
// vergleicht sie mit dem letzten Stand von einem früheren Tag und lässt Claude eine kurze Zusammenfassung schreiben.
// Ergebnis: eine Zeile pro Tag in der Tabelle injury_reports. Die Kachel „Ausfälle“ (ausfaelle.js) liest daraus.
// Aufruf 1: pg_cron um 5 und 6 Uhr UTC mit Header x-cron-token; läuft nur, wenn es in Berlin 7 Uhr ist.
// Mit {"force": true} im Body (nur mit Token) läuft er sofort, zum Testen.
// Aufruf 2: aus der App (angemeldet) über den Knopf „Aktualisieren“.
// Nutzung nur privat für Tim (Ligainsider-AGB: ausschließlich private Zwecke), ein Abruf pro Lauf.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { DOMParser } from "jsr:@b-fuze/deno-dom";
import Anthropic from "npm:@anthropic-ai/sdk";

const SOURCE = "https://www.ligainsider.de/bundesliga/verletzte-und-gesperrte-spieler/";
const BASE = "https://www.ligainsider.de";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Player = { club: string; name: string; url: string; type: string; reason: string; news: string; newsUrl: string; since: string };
type Change = Player & { before?: { type: string; reason: string; news: string } };

const berlin = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
};
const clean = (s: string | null | undefined) => (s || "").replace(/\u00ad/g, "").replace(/\s+/g, " ").trim();
const abs = (h: string | null | undefined) => (h ? (h.startsWith("http") ? h : BASE + h) : "");

function parse(html: string): Player[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (!doc) throw new Error("Seite konnte nicht gelesen werden.");
  const out: Player[] = [];
  for (const sec of doc.querySelectorAll(".personal_table")) {
    const club = clean(sec.querySelector("h2")?.textContent);
    for (const r of sec.querySelectorAll(".small_table_row")) {
      const a = r.querySelector(".small_table_column1 a");
      if (!a) continue; // "Derzeit keine verletzten oder gesperrten Spieler"
      const news = r.querySelector(".small_table_column3 a");
      out.push({
        club,
        name: clean(a.textContent),
        url: abs(a.getAttribute("href")),
        type: clean(r.querySelector(".left_icon img")?.getAttribute("alt")) || "Ausfall",
        reason: clean(r.querySelector(".small_table_column2")?.textContent),
        news: clean(news?.textContent),
        newsUrl: abs(news?.getAttribute("href")),
        since: clean(r.querySelector(".small_table_column4")?.textContent),
      });
    }
  }
  return out;
}

function diff(prev: Player[], cur: Player[]) {
  const key = (p: Player) => p.url || p.club + "|" + p.name;
  const old = new Map(prev.map((p) => [key(p), p]));
  const now = new Map(cur.map((p) => [key(p), p]));
  const added = cur.filter((p) => !old.has(key(p)));
  const back = prev.filter((p) => !now.has(key(p)));
  const changed: Change[] = [];
  for (const p of cur) {
    const o = old.get(key(p));
    if (o && (o.type !== p.type || o.reason !== p.reason || o.news !== p.news)) changed.push({ ...p, before: { type: o.type, reason: o.reason, news: o.news } });
  }
  return { added, back, changed };
}

const line = (p: Player) => `- ${p.name} (${p.club}): ${p.type}${p.reason ? ", " + p.reason : ""}${p.news ? ", News: " + p.news : ""}${p.since ? ", fehlt seit " + p.since : ""}`;

async function summarize(apiKey: string, cur: Player[], d: ReturnType<typeof diff>, firstRun: boolean): Promise<string | null> {
  const client = new Anthropic({ apiKey });
  const text = firstRun
    ? `Erster Lauf, es gibt noch keinen Vergleich. Aktuelle Ausfälle der Bundesliga:\n${cur.map(line).join("\n")}`
    : `Neu ausgefallen:\n${d.added.map(line).join("\n") || "(niemand)"}\n\nWieder dabei (stehen nicht mehr auf der Liste):\n${d.back.map((p) => `- ${p.name} (${p.club}), vorher: ${p.type}${p.reason ? ", " + p.reason : ""}`).join("\n") || "(niemand)"}\n\nStatus geändert:\n${d.changed.map((p) => line(p) + ` (vorher: ${p.before!.type}${p.before!.reason ? ", " + p.before!.reason : ""}${p.before!.news ? ", " + p.before!.news : ""})`).join("\n") || "(niemand)"}\n\nInsgesamt fallen aktuell ${cur.length} Spieler aus.`;
  const msg = await client.messages.create({
    model: "claude-haiku-5-5",
    max_tokens: 1500,
    output_config: {
      effort: "low",
      format: { type: "json_schema", schema: { type: "object", additionalProperties: false, required: ["summary"], properties: { summary: { type: "string" } } } },
    },
    system: `Du schreibst für Tim, der Kickbase (Fantasy-Fußball) spielt, eine kurze Morgen-Zusammenfassung der Bundesliga-Ausfälle (Daten von ligainsider.de).
Schreibe auf Deutsch, locker und knapp, höchstens 3 kurze Sätze, ohne Aufzählungszeichen und ohne Markdown.
Nenne zuerst die wichtigsten Neuigkeiten (neue Verletzungen und Sperren, Rückkehrer), bekannte Stammspieler vor Ersatzspielern.
Erfinde nichts, was nicht in den Daten steht (keine Ausfallzeiten raten). Wenn sich nichts geändert hat, sag das in einem Satz.`,
    messages: [{ role: "user", content: text }],
  } as Anthropic.MessageCreateParamsNonStreaming);
  if (msg.stop_reason !== "end_turn") return null;
  const out = msg.content.find((b) => b.type === "text");
  return out && out.type === "text" ? String(JSON.parse(out.text).summary || "").trim() || null : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Nur POST erlaubt." }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  // Wer ruft auf?
  const cronToken = req.headers.get("x-cron-token");
  let fromCron = false;
  if (cronToken) {
    const { data, error } = await db.rpc("check_ausfaelle_token", { t: cronToken });
    if (error || data !== true) return json({ error: "Nicht erlaubt." }, 401);
    fromCron = true;
  } else {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data, error } = jwt ? await db.auth.getUser(jwt) : { data: null, error: true };
    if (error || !data?.user) return json({ error: "Bitte anmelden." }, 401);
  }

  let force = false;
  try { force = fromCron && (await req.json())?.force === true; } catch { /* kein Body */ }
  const now = berlin();
  if (fromCron && !force && now.hour !== 7) return json({ skipped: "nicht 7 Uhr in Berlin", hour: now.hour });

  const { data: today } = await db.from("injury_reports").select("updated_at").eq("report_date", now.date).maybeSingle();
  if (fromCron && !force && today) return json({ skipped: "heute schon erledigt" });
  if (!fromCron && today && Date.now() - new Date(today.updated_at).getTime() < 15 * 60000) {
    return json({ skipped: "gerade erst aktualisiert" });
  }

  // Seite holen und lesen
  let players: Player[];
  try {
    const res = await fetch(SOURCE, { headers: { "User-Agent": "Mozilla/5.0 (compatible; privater Organizer, 1 Abruf/Tag)", "Accept-Language": "de-DE" } });
    if (!res.ok) return json({ error: `Ligainsider antwortet nicht (${res.status}).` }, 502);
    players = parse(await res.text());
  } catch (e) {
    console.error(e);
    return json({ error: "Ligainsider konnte nicht gelesen werden." }, 502);
  }
  if (!players.length) return json({ error: "Auf der Ligainsider-Seite wurden keine Spieler gefunden. Vielleicht hat sich die Seite geändert." }, 502);

  // Mit dem letzten Stand von einem früheren Tag vergleichen
  const { data: prevRow } = await db.from("injury_reports").select("players").lt("report_date", now.date)
    .order("report_date", { ascending: false }).limit(1).maybeSingle();
  const firstRun = !prevRow;
  const d = diff((prevRow?.players as Player[]) || [], players);

  let summary: string | null = null;
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (apiKey) {
    try { summary = await summarize(apiKey, players, d, firstRun); } catch (e) { console.error("Claude:", e); }
  }

  const row = {
    report_date: now.date, updated_at: new Date().toISOString(), players,
    new_players: firstRun ? [] : d.added, back_players: firstRun ? [] : d.back, changed_players: firstRun ? [] : d.changed,
    summary, first_run: firstRun,
  };
  const { error } = await db.from("injury_reports").upsert(row, { onConflict: "report_date" });
  if (error) { console.error(error); return json({ error: "Speichern fehlgeschlagen." }, 500); }
  return json({ ok: true, date: now.date, count: players.length, new: row.new_players.length, back: row.back_players.length, changed: row.changed_players.length, summary });
});
