'use strict';
/* Kachel „Unterwegs“ auf der Heute-Seite: schnellste Verbindungen ab jetzt mit Echtzeit.
   Daten kommen von der Supabase-Funktion "rmv-trip" (RMV-Schlüssel liegt dort als Secret).
   Der Standort wird nur benutzt, um den passenden Knopf vorzuschlagen und „Von hier“ zu suchen. */
(function () {
  const ROUTES = [
    { id: 'west', label: 'Nach Frankfurt West', near: 'rosbach' },
    { id: 'home_riedberg', label: 'Heim vom Riedberg', near: 'riedberg' },
    { id: 'home_westend', label: 'Heim vom Westend', near: 'westend' }
  ];
  // Orte für die Standorterkennung (Radius in Metern)
  const SPOTS = {
    rosbach: { lat: 50.2985, lon: 8.6990, r: 2500 },
    riedberg: { lat: 50.17205, lon: 8.63085, r: 1200 },
    westend: { lat: 50.1228, lon: 8.6600, r: 1600 } // deckt Westend und Bockenheim ab
  };
  const REFRESH_MS = 60000;
  const T = {
    route: (() => { try { return localStorage.getItem('travelRoute') || ''; } catch (e) { return ''; } })(),
    result: null, error: null, loading: false, at: 0,
    pos: null, near: null, geoAsked: false, node: null, timer: null
  };

  const pad = n => String(n).padStart(2, '0');
  const hm = s => { const d = new Date(s); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const delay = (plan, rt) => (plan && rt ? Math.round((new Date(rt) - new Date(plan)) / 60000) : 0);
  const mins = iso => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?/.exec(iso || ''); return m ? (+(m[1] || 0)) * 60 + (+(m[2] || 0)) : null; };
  const short = s => String(s || '').replace(/^Frankfurt \(Main\)\s*/, '').replace(/\s*Bahnhof$/, '').replace(/^Rosbach v\.d\.Höhe/, 'Rosbach');
  function dist(a, b) {
    const R = 6371000, r = x => x * Math.PI / 180;
    const dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function trainIcon() {
    const t = document.createElement('template');
    t.innerHTML = '<svg class="svg-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 21l-2 0M8.5 17 7 21M15.5 17 17 21"/><circle cx="9" cy="14" r=".6"/><circle cx="15" cy="14" r=".6"/></svg>';
    return t.content.firstChild;
  }

  /* ---------- Standort ---------- */
  function locate(ask) {
    if (!navigator.geolocation || (T.geoAsked && !ask)) return;
    T.geoAsked = true;
    navigator.geolocation.getCurrentPosition(p => {
      T.pos = { lat: p.coords.latitude, lon: p.coords.longitude };
      T.near = Object.keys(SPOTS).find(k => dist(T.pos, SPOTS[k]) <= SPOTS[k].r) || null;
      const sug = ROUTES.find(r => r.near === T.near);
      if (ask && !sug) { search('home_here'); return; }
      if (sug && (!T.route || ask)) search(sug.id); else redraw();
    }, () => { if (ask) { T.error = 'Standort nicht verfügbar. Bitte Standortzugriff erlauben.'; redraw(); } },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
  }
  function autoLocate() {
    // Nur ohne Nachfrage, wenn der Zugriff schon erlaubt ist
    if (T.geoAsked || !navigator.permissions || !navigator.geolocation) return;
    T.geoAsked = true;
    navigator.permissions.query({ name: 'geolocation' }).then(s => { if (s.state === 'granted') { T.geoAsked = false; locate(false); } }).catch(() => {});
  }

  /* ---------- Abruf ---------- */
  async function search(route) {
    const A = window.OrganizerApp;
    if (!A) return;
    T.route = route; T.loading = true; T.error = null;
    if (route !== T.result?.route) T.result = null;
    try { if (route !== 'home_here') localStorage.setItem('travelRoute', route); } catch (e) { /* egal */ }
    redraw();
    const body = { route };
    if (route === 'home_here' && T.pos) { body.lat = T.pos.lat; body.lon = T.pos.lon; }
    try {
      const { data, error } = await A.sb.functions.invoke('rmv-trip', { body });
      if (error) {
        let msg = 'Verbindungen konnten nicht geladen werden.';
        try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* egal */ }
        throw new Error(msg);
      }
      T.result = { ...data, route };
      T.at = Date.now();
    } catch (e) {
      T.error = e.message || String(e);
    } finally {
      T.loading = false;
      redraw();
      schedule();
    }
  }
  function schedule() {
    clearTimeout(T.timer);
    T.timer = setTimeout(() => {
      if (T.route && T.node && document.body.contains(T.node) && !document.hidden) search(T.route);
      else schedule();
    }, REFRESH_MS);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && T.route && T.node && document.body.contains(T.node) && Date.now() - T.at > 30000) search(T.route);
  });

  /* ---------- Darstellung ---------- */
  function timeEl(el, plan, rt, cancelled) {
    const d = delay(plan, rt);
    return el('span', { class: 'tv-time' + (cancelled ? ' x' : '') },
      hm(plan),
      rt && !cancelled ? el('em', { class: d > 0 ? 'late' : 'ok' }, d > 0 ? '+' + d : '±0') : null);
  }
  function tripEl(el, t, first) {
    const rides = t.legs.filter(l => l.type === 'ride');
    const a = t.legs[0], z = t.legs[t.legs.length - 1];
    const r0 = rides[0] || a;
    const dur = mins(t.duration);
    const arrRt = z.arrRt || z.arr, depRt = r0.depRt || r0.dep;
    const leaveIn = Math.round((new Date(a.depRt || a.dep) - Date.now()) / 60000);
    const bad = t.cancelled || !t.reachable;
    return el('div', { class: 'tv-trip' + (first ? ' first' : '') + (bad ? ' bad' : '') },
      el('div', { class: 'tv-main' },
        el('b', {}, hm(depRt) + ' → ' + hm(arrRt)),
        el('span', { class: 'tv-sub' },
          (dur != null ? dur + ' Min · ' : '') + (t.changes ? t.changes + (t.changes === 1 ? ' Umstieg' : ' Umstiege') : 'direkt') +
          (leaveIn >= 0 && first ? ' · los in ' + leaveIn + ' Min' : '')),
        t.cancelled ? el('span', { class: 'tv-warn' }, 'Fällt aus') : !t.reachable ? el('span', { class: 'tv-warn' }, 'Anschluss wackelt') : null),
      el('div', { class: 'tv-legs' }, rides.map(l => el('div', { class: 'tv-leg' + (l.cancelled ? ' x' : '') },
        el('span', { class: 'tv-line' + (/^S/.test(l.line) ? ' s' : /^U/.test(l.line) ? ' u' : /^(RB|RE)/.test(l.line) ? ' r' : '') }, l.line || l.cat || '?'),
        timeEl(el, l.dep, l.depRt, l.cancelled),
        el('span', { class: 'tv-stops' }, short(l.from) + ' → ' + short(l.to) + (l.track ? ' · Gl. ' + l.track : ''))))));
  }
  function build() {
    const A = window.OrganizerApp, el = A.el;
    const sug = ROUTES.find(r => r.near === T.near);
    const btns = ROUTES.map(r => el('button', {
      class: 'tv-btn' + (T.route === r.id ? ' on' : '') + (sug && sug.id === r.id ? ' sug' : ''),
      onclick: () => search(r.id)
    }, r.label));
    btns.push(el('button', {
      class: 'tv-btn' + (T.route === 'home_here' ? ' on' : ''), title: 'Mit Standort: passende Strecke von hier',
      onclick: () => locate(true)
    }, 'Von hier'));
    let body;
    if (T.error) body = el('p', { class: 'hint tv-err' }, T.error);
    else if (T.loading && !T.result) body = el('p', { class: 'hint' }, 'Suche Verbindungen …');
    else if (T.result) {
      const trips = T.result.trips || [];
      const upcoming = trips.filter(t => new Date(t.legs[t.legs.length - 1].arrRt || t.legs[t.legs.length - 1].arr) > Date.now()).slice(0, 3);
      body = upcoming.length
        ? [el('div', { class: 'tv-head' }, T.result.from + ' → ' + T.result.to,
            el('span', {}, (T.loading ? 'aktualisiere …' : 'Stand ' + hm(T.result.fetchedAt)))),
          upcoming.map((t, i) => tripEl(el, t, i === 0))]
        : el('p', { class: 'hint' }, 'Keine Verbindung gefunden.');
    } else body = el('p', { class: 'hint' }, sug ? 'Du bist in der Nähe. Tippe auf „' + sug.label + '“.' : 'Wähle, wohin du willst.');
    const refresh = T.route ? el('button', { class: 'tile-add', title: 'Aktualisieren', 'aria-label': 'Aktualisieren', onclick: () => search(T.route) }, '↻') : null;
    return el('section', { class: 'tile wide tv' },
      el('div', { class: 'tile-head' }, trainIcon(), el('span', {}, 'Unterwegs'), refresh),
      el('div', { class: 'tv-btns' }, btns), body);
  }
  function redraw() {
    if (!T.node || !document.body.contains(T.node)) return;
    const n = build();
    T.node.replaceWith(n);
    T.node = n;
  }

  function tile() {
    if (!window.OrganizerApp) return null;
    autoLocate();
    T.node = build();
    if (T.route && !T.loading && Date.now() - T.at > REFRESH_MS) setTimeout(() => search(T.route), 0);
    return T.node;
  }

  window.OrganizerTravel = { tile };
})();
