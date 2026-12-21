// Supabase Edge Function "rmv-trip"
// Sucht beim RMV die schnellsten Verbindungen ab jetzt, mit Echtzeit (Verspätungen, Ausfälle).
// Der RMV-Schlüssel liegt als Secret RMV_API_KEY bei Supabase, nie in der App.
// Nur angemeldete Nutzer dürfen die Funktion aufrufen (JWT-Prüfung beim Deploy eingeschaltet).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const BASE = "https://www.rmv.de/hapi";

// Feste Orte. Bahnhöfe werden über den Namen gesucht, die Campi über Koordinaten,
// damit der RMV selbst die beste Haltestelle samt Fußweg wählt.
type Place = { label: string; stop?: string; lat?: number; lon?: number };
const PLACES: Record<string, Place> = {
  rosbach: { label: "Rosbach", stop: "Rosbach v.d.Höhe Bahnhof" },
  west: { label: "Frankfurt West", stop: "Frankfurt (Main) West Bahnhof" },
  riedberg: { label: "Campus Riedberg", lat: 50.17205, lon: 8.63085 },
  westend: { label: "Campus Westend", lat: 50.12575, lon: 8.66675 },
};
const ROUTES: Record<string, [string, string]> = {
  west: ["rosbach", "west"],
  home_riedberg: ["riedberg", "rosbach"],
  home_westend: ["westend", "rosbach"],
  home_here: ["here", "rosbach"],
};

const stopCache = new Map<string, { id: string; name: string }>();

async function rmv(path: string, params: Record<string, string>, key: string) {
  const u = new URL(BASE + "/" + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("accessId", key);
  u.searchParams.set("format", "json");
  u.searchParams.set("lang", "de");
  const r = await fetch(u, { headers: { Accept: "application/json" } });
  const text = await r.text();
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(text); } catch { /* kein JSON */ }
  if (!r.ok || data.errorCode) {
    const code = String(data.errorCode || r.status);
    const err = new Error(String(data.errorText || text.slice(0, 200) || "RMV-Fehler")) as Error & { code?: string; status?: number };
    err.code = code; err.status = r.status;
    throw err;
  }
  return data;
}

async function findStop(name: string, key: string) {
  const hit = stopCache.get(name);
  if (hit) return hit;
  const data = await rmv("location.name", { input: name, type: "S", maxNo: "1" }, key);
  const list = (data.stopLocationOrCoordLocation as Array<Record<string, Record<string, string>>> | undefined) || [];
  const s = list.map((x) => x.StopLocation).find(Boolean);
  if (!s) throw new Error("Haltestelle nicht gefunden: " + name);
  const out = { id: s.extId || s.id, name: s.name };
  stopCache.set(name, out);
  return out;
}

const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const iso = (d?: string, t?: string) => (d && t ? `${d}T${t.length === 5 ? t + ":00" : t}` : null);

// deno-lint-ignore no-explicit-any
function simplifyLeg(l: any) {
  const o = l.Origin || {}, d = l.Destination || {};
  const prod = arr(l.Product)[0] || {};
  const line = String(prod.line || prod.name || l.name || "").trim();
  return {
    type: l.type === "JNY" ? "ride" : "walk",
    line,
    cat: String(prod.catOutS || prod.catCode || "").trim(),
    direction: l.direction || null,
    from: o.name, to: d.name,
    dep: iso(o.date, o.time), depRt: iso(o.rtDate || o.date, o.rtTime),
    arr: iso(d.date, d.time), arrRt: iso(d.rtDate || d.date, d.rtTime),
    track: o.rtTrack || o.track || null,
    cancelled: !!(l.cancelled || o.cancelled || d.cancelled),
    reachable: l.reachable !== false,
    dist: l.dist || null,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Nur POST erlaubt." }, 405);

  const key = Deno.env.get("RMV_API_KEY");
  if (!key) return json({ error: "Der RMV-Schlüssel fehlt noch. Bitte RMV_API_KEY in Supabase als Secret anlegen.", code: "NO_KEY" }, 503);

  let body: { route?: string; lat?: number; lon?: number };
  try { body = await req.json(); } catch { return json({ error: "Ungültige Anfrage." }, 400); }
  const route = ROUTES[String(body.route)];
  if (!route) return json({ error: "Unbekannte Strecke." }, 400);

  try {
    const params: Record<string, string> = { numF: "4", numB: "0", originWalk: "1,0,1500", destWalk: "1,0,1500" };
    const labels: string[] = [];
    for (const [i, id] of route.entries()) {
      const side = i === 0 ? "origin" : "dest";
      if (id === "here") {
        const lat = Number(body.lat), lon = Number(body.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return json({ error: "Standort fehlt." }, 400);
        params[side + "CoordLat"] = lat.toFixed(5);
        params[side + "CoordLong"] = lon.toFixed(5);
        labels.push("Dein Standort");
        continue;
      }
      const p = PLACES[id];
      if (p.stop) {
        const s = await findStop(p.stop, key);
        params[side + "Id"] = s.id;
      } else {
        params[side + "CoordLat"] = String(p.lat);
        params[side + "CoordLong"] = String(p.lon);
      }
      labels.push(p.label);
    }
    const data = await rmv("trip", params, key);
    // deno-lint-ignore no-explicit-any
    const trips = arr(data.Trip as any).map((t: any) => {
      const legs = arr(t.LegList?.Leg).map(simplifyLeg);
      const rides = legs.filter((l) => l.type === "ride");
      return {
        duration: t.duration || null,
        changes: Math.max(0, rides.length - 1),
        legs,
        cancelled: legs.some((l) => l.cancelled),
        reachable: legs.every((l) => l.reachable),
      };
    }).filter((t) => t.legs.length);
    return json({ from: labels[0], to: labels[1], trips, fetchedAt: new Date().toISOString() });
  } catch (err) {
    const e = err as Error & { code?: string; status?: number };
    console.error(e.code, e.message);
    if (e.code === "API_AUTH" || e.status === 401 || e.status === 403) return json({ error: "Der RMV-Schlüssel ist ungültig oder noch nicht freigeschaltet." }, 502);
    if (e.code === "API_QUOTA") return json({ error: "Zu viele Anfragen beim RMV. Bitte gleich nochmal versuchen." }, 429);
    if (e.code === "SVC_NO_RESULT" || e.code === "SVC_LOC") return json({ error: "Keine Verbindung gefunden." }, 404);
    return json({ error: "Der RMV ist gerade nicht erreichbar." }, 502);
  }
});
