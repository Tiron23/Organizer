// Supabase Edge Function "rmv-trip"
// Sucht die schnellsten Verbindungen ab jetzt, mit Echtzeit (Verspätungen, Ausfälle).
// Quelle: RMV (offizielle Schnittstelle), sobald das Secret RMV_API_KEY gesetzt ist.
// Bis dahin: Transitous (freie, gemeinnützige Fahrplanauskunft, ohne Schlüssel).
// Ohne RMV-Schlüssel wird der genaue Standort nicht weitergegeben, sondern auf den nächsten
// bekannten Ort (Rosbach, Frankfurt West, Riedberg, Westend, Bockenheim) eingerastet.
// Nur Aufrufe mit gültigem JWT (verify_jwt beim Deploy), keine weitere Nutzerprüfung (Widget).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Feste Orte. stop = Name für die Haltestellensuche, lat/lon = Koordinaten (Campus: Gebäude).
type Place = { label: string; stop?: string; trId?: string; lat: number; lon: number };
const PLACES: Record<string, Place> = {
  rosbach: { label: "Rosbach", stop: "Rosbach v.d.Höhe Bahnhof", trId: "de-DELFI_de:06440:11197", lat: 50.29834, lon: 8.70098 },
  west: { label: "Frankfurt West", stop: "Frankfurt (Main) West Bahnhof", trId: "de-DELFI_de:06412:1204", lat: 50.11930, lon: 8.63940 },
  riedberg: { label: "Campus Riedberg", trId: "de-DELFI_de:06412:60765", lat: 50.17550, lon: 8.62838 },
  westend: { label: "Uni Campus Westend", stop: "Frankfurt (Main) Uni Campus Westend", trId: "de-DELFI_de:06412:1951:1:1", lat: 50.12418, lon: 8.66836 }, // Haltestelle am Campus (Bus 75/36)
  bockenheim: { label: "Bockenheimer Warte", trId: "de-DELFI_de:06412:1201", lat: 50.11995, lon: 8.65393 },
};
const ROUTES: Record<string, [string, string]> = {
  west: ["rosbach", "west"],
  home_riedberg: ["riedberg", "rosbach"],
  home_westend: ["westend", "rosbach"],
  home_here: ["here", "rosbach"],
  here_west: ["here", "west"],
  here_riedberg: ["here", "riedberg"],
  here_westend: ["here", "westend"],
};

// Zeit als Ortszeit Berlin "YYYY-MM-DDTHH:MM:SS" (gleiches Format wie beim RMV)
const BERLIN = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const local = (s?: string | null) => (s ? BERLIN.format(new Date(s)).replace(" ", "T") : null);

const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
function dist(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371000, r = (x: number) => x * Math.PI / 180;
  const dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
class UserError extends Error { constructor(msg: string, public status = 400) { super(msg); } }

/* ---------------- RMV ---------------- */
const RMV = "https://www.rmv.de/hapi";
const rmvStops = new Map<string, string>();

async function rmv(path: string, params: Record<string, string>, key: string) {
  const u = new URL(RMV + "/" + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("accessId", key);
  u.searchParams.set("format", "json");
  u.searchParams.set("lang", "de");
  const r = await fetch(u, { headers: { Accept: "application/json" } });
  const text = await r.text();
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(text); } catch { /* kein JSON */ }
  if (!r.ok || data.errorCode) {
    const err = new Error(String(data.errorText || text.slice(0, 200) || "RMV-Fehler")) as Error & { code?: string; status?: number };
    err.code = String(data.errorCode || r.status); err.status = r.status;
    throw err;
  }
  return data;
}
async function rmvStop(name: string, key: string) {
  const hit = rmvStops.get(name);
  if (hit) return hit;
  const data = await rmv("location.name", { input: name, type: "S", maxNo: "1" }, key);
  const list = (data.stopLocationOrCoordLocation as Array<Record<string, Record<string, string>>> | undefined) || [];
  const s = list.map((x) => x.StopLocation).find(Boolean);
  if (!s) throw new Error("Haltestelle nicht gefunden: " + name);
  rmvStops.set(name, s.extId || s.id);
  return s.extId || s.id;
}
const hafasTime = (d?: string, t?: string) => (d && t ? `${d}T${t.length === 5 ? t + ":00" : t}` : null);
// deno-lint-ignore no-explicit-any
function rmvLeg(l: any) {
  const o = l.Origin || {}, d = l.Destination || {};
  const prod = arr(l.Product)[0] || {};
  return {
    type: l.type === "JNY" ? "ride" : "walk",
    line: String(prod.line || prod.name || l.name || "").trim(),
    cat: String(prod.catOutS || prod.catCode || "").trim(),
    direction: l.direction || null,
    from: o.name, to: d.name,
    fromId: o.id || null, toId: d.id || null, // volle HAFAS-ID (Widget: Link in RMVgo)
    dep: hafasTime(o.date, o.time), depRt: hafasTime(o.rtDate || o.date, o.rtTime),
    arr: hafasTime(d.date, d.time), arrRt: hafasTime(d.rtDate || d.date, d.rtTime),
    track: o.rtTrack || o.track || null,
    cancelled: !!(l.cancelled || o.cancelled || d.cancelled),
    reachable: l.reachable !== false,
    dist: l.dist || null,
  };
}
async function viaRmv(ends: (Place | { here: { lat: number; lon: number } })[], key: string) {
  const params: Record<string, string> = { numF: "4", numB: "0", originWalk: "1,0,1500", destWalk: "1,0,1500" };
  for (const [i, p] of ends.entries()) {
    const side = i === 0 ? "origin" : "dest";
    if ("here" in p) {
      params[side + "CoordLat"] = p.here.lat.toFixed(5);
      params[side + "CoordLong"] = p.here.lon.toFixed(5);
    } else if (p.stop) {
      params[side + "Id"] = await rmvStop(p.stop, key);
    } else {
      params[side + "CoordLat"] = String(p.lat);
      params[side + "CoordLong"] = String(p.lon);
    }
  }
  const data = await rmv("trip", params, key);
  // deno-lint-ignore no-explicit-any
  return arr(data.Trip as any).map((t: any) => {
    const legs = arr(t.LegList?.Leg).map(rmvLeg);
    return {
      duration: t.duration || null,
      changes: Math.max(0, legs.filter((l) => l.type === "ride").length - 1),
      legs,
      cancelled: legs.some((l) => l.cancelled),
      reachable: legs.every((l) => l.reachable),
    };
  }).filter((t) => t.legs.length);
}

/* ---------------- Transitous (ohne Schlüssel) ---------------- */
const TR = "https://api.transitous.org/api";
const TR_HEADERS = { Accept: "application/json", "User-Agent": "Organizer-App/1.0 (private, nicht kommerziell)" };
const trStops = new Map<string, string>();

async function tr(path: string, params: Record<string, string>) {
  const u = new URL(TR + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: TR_HEADERS });
  if (!r.ok) {
    const err = new Error("Transitous " + r.status + ": " + (await r.text()).slice(0, 200)) as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return await r.json();
}
async function trPlace(p: Place) {
  if (p.trId) return p.trId;
  if (!p.stop) return `${p.lat},${p.lon}`;
  const hit = trStops.get(p.stop);
  if (hit) return hit;
  try {
    const list = await tr("/v1/geocode", { text: p.stop, type: "STOP", place: `${p.lat},${p.lon}`, placeBias: "5" });
    // deno-lint-ignore no-explicit-any
    const s = (list as any[]).find((m) => m.type === "STOP" && m.id && dist(m, p) < 1500);
    if (s) { trStops.set(p.stop, s.id); return s.id as string; }
  } catch (e) { console.error("geocode", (e as Error).message); }
  return `${p.lat},${p.lon}`;
}
const TR_RIDE_NAMES: Record<string, string> = { SUBWAY: "U", METRO: "U", SUBURBAN: "S", TRAM: "Tram", BUS: "Bus", REGIONAL_RAIL: "RB", REGIONAL_FAST_RAIL: "RE" };
// deno-lint-ignore no-explicit-any
function trLeg(l: any) {
  const ride = l.mode !== "WALK" && l.mode !== "BIKE" && l.mode !== "CAR";
  const line = String(l.routeShortName || l.displayName || l.tripShortName || "").replace(/\s*\(\d+\)\s*$/, "").trim();
  const rt = !!l.realTime;
  return {
    type: ride ? "ride" : "walk",
    line: ride ? line || TR_RIDE_NAMES[l.mode] || "" : "",
    cat: ride ? TR_RIDE_NAMES[l.mode] || l.mode : "",
    direction: l.headsign || null,
    from: l.from?.name, to: l.to?.name,
    fromId: null, toId: null,
    dep: local(l.scheduledStartTime || l.startTime), depRt: rt ? local(l.startTime) : null,
    arr: local(l.scheduledEndTime || l.endTime), arrRt: rt ? local(l.endTime) : null,
    track: l.from?.track || l.from?.scheduledTrack || null,
    cancelled: !!(l.cancelled || l.from?.cancelled || l.to?.cancelled),
    reachable: true,
    dist: l.distance ? Math.round(l.distance) : null,
  };
}
async function viaTransitous(ends: Place[]) {
  const [from, to] = await Promise.all(ends.map(trPlace));
  const data = await tr("/v6/plan", {
    fromPlace: from, toPlace: to, time: new Date().toISOString(),
    numItineraries: "4", maxPreTransitTime: "1200", maxPostTransitTime: "1200",
    language: "de",
  });
  // deno-lint-ignore no-explicit-any
  return arr((data as any).itineraries).map((it: any) => {
    const legs = arr(it.legs).map(trLeg).filter((l) => l.type === "ride" || (l.dist ?? 1) > 0);
    const s = it.legs?.[0], e = it.legs?.[it.legs.length - 1];
    const dur = s && e ? Math.round((new Date(e.endTime).getTime() - new Date(s.startTime).getTime()) / 60000) : Math.round((it.duration || 0) / 60);
    return {
      duration: `PT${Math.floor(dur / 60) ? Math.floor(dur / 60) + "H" : ""}${dur % 60}M`,
      changes: Math.max(0, it.transfers ?? legs.filter((l) => l.type === "ride").length - 1),
      legs,
      cancelled: legs.some((l) => l.cancelled),
      reachable: true,
    };
  }).filter((t) => t.legs.length);
}

/* ---------------- Anfrage ---------------- */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Nur POST erlaubt." }, 405);

  let body: { route?: string; lat?: number; lon?: number };
  try { body = await req.json(); } catch { return json({ error: "Ungültige Anfrage." }, 400); }
  const route = ROUTES[String(body.route)];
  if (!route) return json({ error: "Unbekannte Strecke." }, 400);
  const key = Deno.env.get("RMV_API_KEY");

  try {
    let here: { lat: number; lon: number } | null = null;
    if (route.includes("here")) {
      const lat = Number(body.lat), lon = Number(body.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new UserError("Standort fehlt.");
      here = { lat, lon };
    }
    const labels: string[] = [];
    // deno-lint-ignore no-explicit-any
    const ends: any[] = route.map((id) => {
      if (id !== "here") { labels.push(PLACES[id].label); return PLACES[id]; }
      if (key) { labels.push("Dein Standort"); return { here }; }
      // Ohne RMV: nächsten bekannten Ort nehmen, genauer Standort bleibt hier
      const near = Object.values(PLACES).map((p) => ({ p, d: dist(here!, p) })).sort((a, b) => a.d - b.d)[0];
      if (!near || near.d > 3000) throw new UserError("„Von hier“ geht ohne RMV-Schlüssel nur in der Nähe von Rosbach, Frankfurt West, Riedberg, Westend oder Bockenheim.", 422);
      labels.push(near.p.label);
      return near.p;
    });
    if (ends[0] === ends[1]) throw new UserError("Du bist schon da.", 422);

    const trips = key ? await viaRmv(ends, key) : await viaTransitous(ends);
    return json({ from: labels[0], to: labels[1], trips, source: key ? "rmv" : "transitous", fetchedAt: new Date().toISOString() });
  } catch (err) {
    const e = err as Error & { code?: string; status?: number };
    if (e instanceof UserError) return json({ error: e.message }, e.status);
    console.error(e.code || e.status, e.message);
    if (key) {
      if (e.code === "API_AUTH" || e.status === 401 || e.status === 403) return json({ error: "Der RMV-Schlüssel ist ungültig oder noch nicht freigeschaltet." }, 502);
      if (e.code === "API_QUOTA") return json({ error: "Zu viele Anfragen beim RMV. Bitte gleich nochmal versuchen." }, 429);
      if (e.code === "SVC_NO_RESULT" || e.code === "SVC_LOC") return json({ error: "Keine Verbindung gefunden." }, 404);
      return json({ error: "Der RMV ist gerade nicht erreichbar." }, 502);
    }
    if (e.status === 429) return json({ error: "Zu viele Anfragen. Bitte gleich nochmal versuchen." }, 429);
    return json({ error: "Die Fahrplanauskunft ist gerade nicht erreichbar." }, 502);
  }
});
