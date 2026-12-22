// Supabase Edge Function "ai-parse"
// Wandelt einen gesprochenen oder getippten Satz in Aufgaben, Termine und Lerneinheiten um.
// Der Claude-API-Schlüssel liegt als Secret ANTHROPIC_API_KEY bei Supabase, nie in der App.
// Die Funktion liest und schreibt keine Datenbank: Sie gibt nur Vorschläge zurück,
// die App speichert sie dann mit Tims eigener Anmeldung.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const nullable = (type: string, extra: Record<string, unknown> = {}) => ({ anyOf: [{ type, ...extra }, { type: "null" }] });

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "title", "module_id", "date", "start_time", "end_time", "end_date", "all_day", "kind", "location", "priority", "notes", "duration_min"],
        properties: {
          type: { type: "string", enum: ["task", "event", "study"] },
          title: { type: "string" },
          module_id: nullable("string"),
          date: nullable("string"),
          start_time: nullable("string"),
          end_time: nullable("string"),
          end_date: nullable("string"),
          all_day: { type: "boolean" },
          kind: { type: "string", enum: ["termin", "vorlesung", "abgabe", "klausur"] },
          location: nullable("string"),
          priority: { type: "integer", enum: [1, 2, 3] },
          notes: nullable("string"),
          duration_min: nullable("integer"),
        },
      },
    },
  },
};

const SYSTEM = `Du bist der Eingabe-Assistent in Tims persönlichem Organizer (Student, Deutschland, Zeitzone Europe/Berlin).
Tim sagt oder tippt einen Satz. Er stammt oft von der Android-Spracherkennung und kann Hörfehler enthalten:
falsch geschriebene oder ähnlich klingende Wörter, englische Schreibweisen, fehlende Satzzeichen, Zahlen als Wörter
(z. B. "bohlen", "Bowling" oder "Bolen" für "Bowlen", "achtundzwanzigsten zwölften" für 28.12.). Deute so etwas nach Klang und Sinn
und schreibe den Titel richtig. Ein Datum plus irgendeine Tätigkeit oder ein Name ergibt einen Termin, auch wenn das Wort selten ist.
Zerlege ihn in einzelne Einträge:
- "task": Aufgabe, etwas zu erledigen. date = Fälligkeit (YYYY-MM-DD) oder null.
- "event": Termin mit Zeitpunkt. date = Tag, start_time/end_time als HH:MM (24 h) oder null. Ohne Uhrzeit: all_day = true.
  kind: "klausur" für Prüfungen/Klausuren, "abgabe" für Abgaben/Deadlines mit festem Zeitpunkt, "vorlesung" für Vorlesungen/Übungen/Tutorien, sonst "termin".
  end_date nur bei mehrtägigen Terminen, sonst null.
- "study": Lerneinheit für den Lernplan ("lernen", "wiederholen", "Lernblock"). date = geplanter Tag, duration_min wenn genannt.
Regeln:
- Relative Angaben ("morgen", "nächsten Dienstag", "in zwei Wochen", "Freitag") vom heutigen Datum aus auflösen. Ein Wochentag ohne "nächste" meint das nächste Vorkommen ab heute.
- module_id nur setzen, wenn der Satz klar eines der genannten Module meint (auch Abkürzungen oder ähnlich klingende Wörter). Sonst null.
- Titel kurz und natürlich auf Deutsch, ohne Datum, Uhrzeit oder Modulnamen, wenn diese schon in eigenen Feldern stehen.
- priority: 1 bei "wichtig/dringend", 3 bei "irgendwann/unwichtig", sonst 2.
- Felder, die nicht passen, auf null setzen (bei Aufgaben z. B. start_time). notes nur für zusätzliche Details.
- Wenn klar ist, dass Tim etwas eintragen will, aber die Art unklar ist, lege eine Aufgabe mit dem sinngemäßen Text als Titel an.
- Ist der Text nur ein abgebrochener Satzanfang ohne eigentlichen Inhalt (z. B. "Morgen", "Ich muss noch", "ähm"), gib eine leere Liste zurück. Erfinde nie Platzhalter-Titel wie "Neuer Eintrag".`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Nur POST erlaubt." }, 405);

  // Nur angemeldete Nutzer dürfen die KI benutzen (der öffentliche Publishable Key allein reicht nicht).
  const auth = req.headers.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Bitte zuerst anmelden." }, 401);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY") || req.headers.get("apikey") || "");
  const { data: who, error: whoErr } = await sb.auth.getUser(token);
  if (whoErr || !who?.user) return json({ error: "Bitte zuerst anmelden." }, 401);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "Der KI-Schlüssel fehlt noch. Bitte ANTHROPIC_API_KEY in Supabase als Secret anlegen." }, 503);

  let body: { text?: string; today?: string; weekday?: string; now?: string; modules?: { id: string; name: string }[] };
  try { body = await req.json(); } catch { return json({ error: "Ungültige Anfrage." }, 400); }
  const text = (body.text || "").trim();
  if (!text) return json({ error: "Kein Text." }, 400);
  if (text.length > 2000) return json({ error: "Der Text ist zu lang (höchstens 2000 Zeichen)." }, 400);
  const modules = (body.modules || []).slice(0, 100).map((m) => ({ id: String(m.id), name: String(m.name).slice(0, 80) }));

  const context = `Heute ist ${body.weekday || ""}, ${body.today}, aktuelle Uhrzeit ${body.now || "unbekannt"}.
Module (id: Name):
${modules.length ? modules.map((m) => `${m.id}: ${m.name}`).join("\n") : "(keine)"}

Tims Eingabe:
<eingabe>${text}</eingabe>`;

  const client = new Anthropic({ apiKey });
  try {
    const msg = await client.messages.create({
      model: "claude-haiku-5-5",
      max_tokens: 4000,
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: "user", content: context }],
    } as Anthropic.MessageCreateParamsNonStreaming);
    if (msg.stop_reason === "refusal") return json({ error: "Die KI hat die Eingabe abgelehnt." }, 422);
    if (msg.stop_reason === "max_tokens") return json({ error: "Die Eingabe war zu umfangreich. Bitte in kleineren Teilen versuchen." }, 422);
    const out = msg.content.find((b) => b.type === "text");
    const parsed = out && out.type === "text" ? JSON.parse(out.text) : { items: [] };
    const ids = new Set(modules.map((m) => m.id));
    const items = (parsed.items || []).map((it: Record<string, unknown>) => ({ ...it, module_id: it.module_id && ids.has(String(it.module_id)) ? it.module_id : null }));
    return json({ items, usage: msg.usage });
  } catch (err) {
    console.error(err);
    if (err instanceof Anthropic.AuthenticationError) return json({ error: "Der KI-Schlüssel ist ungültig." }, 502);
    if (err instanceof Anthropic.PermissionDeniedError) return json({ error: "Kein Zugriff mit diesem KI-Schlüssel." }, 502);
    if (err instanceof Anthropic.RateLimitError) return json({ error: "Zu viele Anfragen oder Ausgabenlimit erreicht. Später nochmal versuchen." }, 429);
    if (err instanceof Anthropic.APIError && "status" in err) {
      const m = String((err as Error).message || "");
      if (/credit|balance/i.test(m)) return json({ error: "Das KI-Guthaben ist aufgebraucht. Bitte in der Claude Console aufladen." }, 402);
      return json({ error: "Die KI ist gerade nicht erreichbar (" + (err as { status?: number }).status + ")." }, 502);
    }
    return json({ error: "Die KI ist gerade nicht erreichbar." }, 502);
  }
});
