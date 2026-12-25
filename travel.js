'use strict';
/* Kachel „Unterwegs“ auf der Heute-Seite: schnellste Verbindungen ab jetzt mit Echtzeit.
   Daten kommen von der Supabase-Funktion "rmv-trip" (RMV-Schlüssel liegt dort als Secret).
   Start ist immer der aktuelle Standort, gewählt wird nur das Ziel. */
(function () {
  const ROUTES = [
    { id: 'home_here', label: 'Nach Hause', near: ['riedberg', 'westend'] },
    { id: 'here_west', label: 'Bockenheim', near: ['rosbach'] }, // fährt bis Frankfurt West, Rest zu Fuß
    { id: 'here_riedberg', label: 'Riedberg', near: [] },
    { id: 'here_westend', label: 'Campus Westend', near: [] }
  ];
  // Orte für die Standorterkennung (Radius in Metern)
  const SPOTS = {
    rosbach: { lat: 50.2985, lon: 8.6990, r: 2500 },
    riedberg: { lat: 50.17205, lon: 8.63085, r: 1200 },
    westend: { lat: 50.1228, lon: 8.6600, r: 1600 } // deckt Westend und Bockenheim ab
  };
  const REFRESH_MS = 60000;
  const T = {
    route: (() => { try { const r = localStorage.getItem('travelRoute') || ''; return ROUTES.some(x => x.id === r) ? r : ''; } catch (e) { return ''; } })(),
    result: null, error: null, loading: false, at: 0,
    pos: null, near: null, geoAsked: false, node: null, timer: null
  };
  const suggested = () => ROUTES.find(r => r.near.includes(T.near));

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
  // target: Strecke ab Standort (z. B. 'home_here'); ohne target nur Vorschlag des passenden Knopfs
  function locate(target) {
    if (!navigator.geolocation) { if (target) { T.route = target; T.error = 'Dieses Gerät gibt keinen Standort heraus.'; redraw(); } return; }
    if (T.geoAsked && !target) return;
    T.geoAsked = true;
    if (target) { T.route = target; T.loading = true; T.error = null; T.result = null; redraw(); }
    navigator.geolocation.getCurrentPosition(p => {
      T.pos = { lat: p.coords.latitude, lon: p.coords.longitude };
      T.near = Object.keys(SPOTS).find(k => dist(T.pos, SPOTS[k]) <= SPOTS[k].r) || null;
      const sug = suggested();
      if (target) { search(target); return; }
      if (sug && !T.route) search(sug.id); else redraw();
    }, () => { if (target) { T.loading = false; T.error = 'Standort nicht verfügbar. Bitte Standortzugriff erlauben.'; redraw(); } },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
  }
  function autoLocate() {
    // Nur ohne Nachfrage, wenn der Zugriff schon erlaubt ist
    if (T.geoAsked || !navigator.permissions || !navigator.geolocation) return;
    T.geoAsked = true;
    navigator.permissions.query({ name: 'geolocation' }).then(s => { if (s.state === 'granted') { T.geoAsked = false; locate(null); } }).catch(() => {});
  }

  /* ---------- Abruf ---------- */
  async function search(route) {
    const A = window.OrganizerApp;
    if (!A) return;
    T.route = route; T.loading = true; T.error = null;
    if (route !== T.result?.route) T.result = null;
    try { localStorage.setItem('travelRoute', route); } catch (e) { /* egal */ }
    redraw();
    const body = { route };
    if (T.pos) { body.lat = T.pos.lat; body.lon = T.pos.lon; }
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
      if (T.route && T.node && document.body.contains(T.node) && !document.hidden) refresh();
      else schedule();
    }, REFRESH_MS);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && T.route && T.node && document.body.contains(T.node) && Date.now() - T.at > 30000) refresh();
  });
  // Ab Standort: Standort neu holen, sonst einfach neu suchen
  function refresh() { T.geoAsked = false; locate(T.route); }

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
        el('b', { class: t.cancelled ? 'x' : '' }, hm(depRt) + ' → ' + hm(arrRt)),
        !t.cancelled && rides.length && delay(rides[rides.length - 1].arr, rides[rides.length - 1].arrRt) > 0 ? el('em', { class: 'tv-late' }, 'Ankunft +' + delay(rides[rides.length - 1].arr, rides[rides.length - 1].arrRt)) : null,
        el('span', { class: 'tv-sub' },
          (dur != null ? dur + ' Min · ' : '') + (t.changes ? t.changes + (t.changes === 1 ? ' Umstieg' : ' Umstiege') : 'direkt') +
          (leaveIn >= 0 && first && !bad ? ' · los in ' + leaveIn + ' Min' : '')),
        t.cancelled ? el('span', { class: 'tv-warn' }, 'Fällt aus') : !t.reachable ? el('span', { class: 'tv-warn' }, 'Anschluss wackelt') : null),
      el('div', { class: 'tv-legs' }, rides.map(l => el('div', { class: 'tv-leg' + (l.cancelled ? ' x' : '') },
        el('span', { class: 'tv-line' + (/^S/.test(l.line) ? ' s' : /^U/.test(l.line) ? ' u' : /^(RB|RE)/.test(l.line) ? ' r' : '') }, l.line || l.cat || '?'),
        timeEl(el, l.dep, l.depRt, l.cancelled),
        el('span', { class: 'tv-stops' }, short(l.from) + ' → ' + short(l.to) + (l.track ? ' · Gl. ' + l.track : ''))))));
  }
  function build() {
    const A = window.OrganizerApp, el = A.el;
    const sug = suggested();
    const btns = [el('span', { class: 'tv-lbl' }, 'Von hier nach'), ROUTES.map(r => el('button', {
      class: 'tv-btn' + (T.route === r.id ? ' on' : '') + (sug && sug.id === r.id ? ' sug' : ''),
      onclick: () => { T.geoAsked = false; locate(r.id); }
    }, r.label))];
    let body;
    if (T.error) body = el('p', { class: 'hint tv-err' }, T.error);
    else if (T.loading && !T.result) body = el('p', { class: 'hint' }, 'Suche Verbindungen …');
    else if (T.result) {
      const trips = T.result.trips || [];
      const firstRide = t => t.legs.find(l => l.type === 'ride') || t.legs[0];
      const depOf = t => { const f = firstRide(t); return new Date(f.depRt || f.dep).getTime(); };
      // Die nächsten 3 nach Abfahrt, egal über welchen Weg; Ausfälle bleiben durchgestrichen sichtbar
      const upcoming = trips.filter(t => depOf(t) > Date.now() - 60000).sort((a, b) => depOf(a) - depOf(b)).slice(0, 3);
      body = upcoming.length
        ? [el('div', { class: 'tv-head' }, T.result.from + ' → ' + T.result.to,
            el('span', {}, (T.loading ? 'aktualisiere …' : 'Stand ' + hm(T.result.fetchedAt)))),
          upcoming.map((t, i) => tripEl(el, t, i === 0)),
          T.result.source === 'transitous' ? el('div', { class: 'tv-src' }, 'Daten: ',
            el('a', { href: 'https://transitous.org/sources/', target: '_blank', rel: 'noopener' }, 'Transitous'),
            ' (übergangsweise, bis der RMV-Schlüssel da ist)') : null]
        : el('p', { class: 'hint' }, 'Keine Verbindung gefunden.');
    } else body = el('p', { class: 'hint' }, sug ? 'Vorschlag: „' + sug.label + '“.' : 'Wähle, wohin du willst. Start ist dein aktueller Standort.');
    const refreshBtn = T.route ? el('button', { class: 'tile-add', title: 'Aktualisieren', 'aria-label': 'Aktualisieren', onclick: refresh }, '↻') : null;
    return el('section', { class: 'tile wide tv' },
      el('div', { class: 'tile-head' }, trainIcon(), el('span', {}, 'Unterwegs'), refreshBtn),
      el('div', { class: 'tv-btns tv-here' }, btns), body);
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
    if (T.route && !T.loading && Date.now() - T.at > REFRESH_MS) setTimeout(refresh, 0);
    return T.node;
  }

  window.OrganizerTravel = { tile };
})();
