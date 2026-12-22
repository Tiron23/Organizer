// Supabase Edge Function "rmv-widget"
// Zugang für das Android-Widget „Nächste Verbindung“. Das Widget meldet sich nicht bei Supabase an
// (das würde die Anmeldung in der App stören), sondern nutzt einen eigenen Zugang, der nur Verbindungen abrufen darf.
//
// POST { action: "token" } mit der Anmeldung aus der App  -> { token }, 180 Tage gültig
// POST { route, lat, lon } mit Kopfzeile X-Widget-Token   -> Antwort von rmv-trip
//
// verify_jwt ist beim Deploy AUS, die Prüfung passiert hier: Anmeldung bei "token", sonst Signatur und Ablauf.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const URL_BASE = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ROUTES = ["home_here", "here_west", "here_riedberg", "here_westend"];
const DAYS = 180;

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// Eigener Signaturschlüssel, abgeleitet aus dem Service-Schlüssel, der den Server nie verlässt.
let keyPromise: Promise<CryptoKey> | null = null;
function signKey() {
  keyPromise ??= (async () => {
    const base = await crypto.subtle.importKey("raw", enc.encode(SERVICE), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const raw = await crypto.subtle.sign("HMAC", base, enc.encode("rmv-widget-token-v1"));
    return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  })();
  return keyPromise;
}

async function makeToken(userId: string) {
  const payload = b64(enc.encode(JSON.stringify({ sub: userId, exp: Date.now() + DAYS * 864e5 })));
  const sig = await crypto.subtle.sign("HMAC", await signKey(), enc.encode(payload));
  return payload + "." + b64(new Uint8Array(sig));
}

async function validToken(token: string) {
  try {
    const [payload, sig] = token.split(".");
    if (!(await crypto.subtle.verify("HMAC", await signKey(), unb64(sig), enc.encode(payload)))) return false;
    return JSON.parse(new TextDecoder().decode(unb64(payload))).exp > Date.now();
  } catch { return false; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Nur POST erlaubt." }, 405);
  let body: { action?: string; route?: string; lat?: unknown; lon?: unknown };
  try { body = await req.json(); } catch { return json({ error: "Ungültige Anfrage." }, 400); }
  if (!body || typeof body !== "object") return json({ error: "Ungültige Anfrage." }, 400);

  if (body.action === "token") {
    const r = await fetch(URL_BASE + "/auth/v1/user", { headers: { apikey: ANON, Authorization: req.headers.get("Authorization") || "" } });
    const user = r.ok ? await r.json() : null;
    if (!user?.id) return json({ error: "Bitte in der App anmelden." }, 401);
    return json({ token: await makeToken(user.id) });
  }

  if (!(await validToken(req.headers.get("X-Widget-Token") || ""))) return json({ error: "Zugang abgelaufen." }, 401);
  const { route, lat, lon } = body;
  if (typeof route !== "string" || !ROUTES.includes(route) || typeof lat !== "number" || typeof lon !== "number") return json({ error: "Ungültige Anfrage." }, 400);
  try {
    const r = await fetch(URL_BASE + "/functions/v1/rmv-trip", {
      method: "POST",
      headers: { apikey: ANON, Authorization: "Bearer " + ANON, "Content-Type": "application/json" },
      body: JSON.stringify({ route, lat, lon }),
    });
    // 401 heißt für das Widget „neuer Zugang nötig“, das gilt hier nicht.
    return json(await r.json(), r.status === 401 ? 502 : r.status);
  } catch (e) {
    console.error(e);
    return json({ error: "Verbindungen nicht verfügbar." }, 502);
  }
});
