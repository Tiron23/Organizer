'use strict';
/* Kachel „Ausfälle“ auf der Heute-Seite: verletzte und gesperrte Bundesliga-Spieler (für Kickbase).
   Die Supabase-Funktion "ligainsider-ausfaelle" liest jeden Morgen um 7 Uhr ligainsider.de,
   vergleicht mit dem Vortag und speichert eine KI-Zusammenfassung in der Tabelle injury_reports.
   Diese Datei liest nur die neueste Zeile und zeigt sie an. */
(function () {
  const RELOAD_MS = 10 * 60000;
  const A_ = { report: null, error: null, loading: false, refreshing: false, at: 0, open: false, node: null };

  const pad = n => String(n).padStart(2, '0');
  function stamp(r) {
    const d = new Date(r.updated_at);
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const day = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - t) / 86400000);
    const hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    return (day === 0 ? 'heute ' : day === -1 ? 'gestern ' : d.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' }) + ' ') + hm;
  }
  function kindClass(type) {
    if (/karte/i.test(type)) return 'card';
    if (/aufbau/i.test(type)) return 'build';
    if (/angeschlagen|fraglich/i.test(type)) return 'doubt';
    return 'hurt';
  }
  function bandageIcon() {
    const t = document.createElement('template');
    t.innerHTML = '<svg class="svg-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="8" width="18" height="8" rx="4" transform="rotate(-45 12 12)"/><path d="M10 10h.01M14 14h.01M10 14h.01M14 10h.01"/></svg>';
    return t.content.firstChild;
  }

  /* ---------- Daten ---------- */
  async function load() {
    const A = window.OrganizerApp;
    if (!A || A_.loading) return;
    A_.loading = true;
    try {
      const { data, error } = await A.sb.from('injury_reports').select('*').order('report_date', { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      A_.report = data; A_.error = null; A_.at = Date.now();
    } catch (e) {
      A_.error = 'Ausfälle konnten nicht geladen werden.';
    } finally {
      A_.loading = false;
      redraw();
    }
  }
  async function refresh() {
    const A = window.OrganizerApp;
    if (!A || A_.refreshing) return;
    A_.refreshing = true; redraw();
    try {
      const { data, error } = await A.sb.functions.invoke('ligainsider-ausfaelle', { body: {} });
      if (error) {
        let msg = 'Aktualisieren hat nicht geklappt.';
        try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* egal */ }
        throw new Error(msg);
      }
      if (data && data.skipped) A.toast('Ist schon aktuell.');
    } catch (e) {
      A.toast(e.message || String(e));
    } finally {
      A_.refreshing = false;
      await load();
    }
  }

  /* ---------- Darstellung ---------- */
  function playerEl(el, p, extra, opt) {
    opt = opt || {};
    const what = [p.type, p.reason].filter(Boolean).join(': ');
    return el('div', { class: 'au-p k-' + (opt.back ? 'back' : kindClass(p.type)) },
      el('i', { class: 'au-dot', title: p.type }),
      el('div', { class: 'au-txt' },
        el('div', {}, el('a', { href: p.newsUrl || p.url, target: '_blank', rel: 'noopener' }, el('b', {}, p.name)),
          opt.noClub ? null : el('span', { class: 'au-club' }, ' · ' + p.club)),
        el('div', { class: 'au-sub' }, extra || [what, p.news && p.news !== p.reason ? p.news : ''].filter(Boolean).join(' · ') + (p.since ? ' · seit ' + p.since : ''))));
  }
  function group(el, title, cls, list, fn) {
    if (!list || !list.length) return null;
    return [el('div', { class: 'group-title au-gt ' + cls }, title + ' (' + list.length + ')'), list.map(fn)];
  }
  function build() {
    const A = window.OrganizerApp, el = A.el;
    const r = A_.report;
    const refreshBtn = el('button', { class: 'tile-add', title: 'Jetzt aktualisieren', 'aria-label': 'Jetzt aktualisieren', onclick: refresh, disabled: A_.refreshing }, A_.refreshing ? '…' : '↻');
    let body;
    if (A_.error && !r) body = el('p', { class: 'hint tv-err' }, A_.error);
    else if (!r) body = el('p', { class: 'hint' }, A_.loading ? 'Lade Ausfälle …' : 'Noch keine Daten. Die erste Übersicht kommt morgen um 7 Uhr, oder tippe auf ↻.');
    else {
      const all = r.players || [];
      const byClub = {};
      all.forEach(p => { (byClub[p.club] = byClub[p.club] || []).push(p); });
      body = [
        el('div', { class: 'au-meta' }, 'Stand ' + stamp(r) + ' · ' + all.length + ' Ausfälle', el('a', { href: 'https://www.ligainsider.de/bundesliga/verletzte-und-gesperrte-spieler/', target: '_blank', rel: 'noopener' }, 'Ligainsider')),
        r.summary ? el('p', { class: 'au-sum' }, r.summary) : null,
        group(el, 'Neu', 'red', r.new_players, p => playerEl(el, p)),
        group(el, 'Wieder dabei', 'green', r.back_players, p => playerEl(el, p, 'Nicht mehr auf der Liste (vorher ' + p.type + (p.reason ? ': ' + p.reason : '') + ')', { back: true })),
        group(el, 'Geändert', '', r.changed_players, p => playerEl(el, p)),
        !r.first_run && !(r.new_players || []).length && !(r.back_players || []).length && !(r.changed_players || []).length
          ? el('p', { class: 'hint' }, 'Seit gestern keine Änderungen.') : null,
        el('button', { class: 'au-toggle', onclick: () => { A_.open = !A_.open; redraw(); } }, A_.open ? 'Liste ausblenden' : 'Alle Ausfälle nach Verein'),
        A_.open ? Object.keys(byClub).map(c => [el('div', { class: 'group-title au-gt' }, c), byClub[c].map(p => playerEl(el, p, null, { noClub: true }))]) : null
      ];
    }
    return el('section', { class: 'tile wide au' },
      el('div', { class: 'tile-head' }, bandageIcon(), el('span', {}, 'Ausfälle'), refreshBtn), body);
  }
  function redraw() {
    if (!A_.node || !document.body.contains(A_.node)) return;
    const n = build();
    A_.node.replaceWith(n);
    A_.node = n;
  }
  function tile() {
    if (!window.OrganizerApp) return null;
    A_.node = build();
    if (!A_.loading && Date.now() - A_.at > RELOAD_MS) setTimeout(load, 0);
    return A_.node;
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && A_.node && document.body.contains(A_.node) && Date.now() - A_.at > RELOAD_MS) load();
  });

  window.OrganizerAusfaelle = { tile };
})();
