'use strict';
/* Kachel „Kickbase“ auf der Heute-Seite: neue Verletzungen und Sperren in der Bundesliga (für Kickbase).
   Die Supabase-Funktion "ligainsider-ausfaelle" liest jeden Morgen um 7 Uhr ligainsider.de,
   vergleicht mit dem Vortag und speichert eine KI-Zusammenfassung in der Tabelle injury_reports.
   Diese Datei liest nur die neueste Zeile und zeigt sie an. */
(function () {
  const RELOAD_MS = 10 * 60000;
  const A_ = { report: null, error: null, loading: false, refreshing: false, at: 0, node: null };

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
  function ballIcon() {
    const t = document.createElement('template');
    t.innerHTML = '<svg class="svg-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5l4.3 3.1-1.6 5h-5.4l-1.6-5z"/><path d="M12 7.5V3.2M16.3 10.6l4.2-1.4M14.7 15.6l2.6 3.6M9.3 15.6l-2.6 3.6M7.7 10.6 3.5 9.2"/></svg>';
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
  function playerEl(el, p, extra) {
    const what = [p.type, p.reason].filter(Boolean).join(': ');
    return el('div', { class: 'au-p k-' + kindClass(p.type) },
      el('i', { class: 'au-dot', title: p.type }),
      el('div', { class: 'au-txt' },
        el('div', {}, el('a', { href: p.newsUrl || p.url, target: '_blank', rel: 'noopener' }, el('b', {}, p.name)),
          el('span', { class: 'au-club' }, ' · ' + p.club)),
        el('div', { class: 'au-sub' }, extra || [what, p.news && p.news !== p.reason ? p.news : ''].filter(Boolean).join(' · ') + (p.since ? ' · seit ' + p.since : ''))));
  }
  function build() {
    const A = window.OrganizerApp, el = A.el;
    const r = A_.report;
    const refreshBtn = el('button', { class: 'tile-add', title: 'Jetzt aktualisieren', 'aria-label': 'Jetzt aktualisieren', onclick: refresh, disabled: A_.refreshing }, A_.refreshing ? '…' : '↻');
    let body;
    if (A_.error && !r) body = el('p', { class: 'hint tv-err' }, A_.error);
    else if (!r) body = el('p', { class: 'hint' }, A_.loading ? 'Lade Ausfälle …' : 'Noch keine Daten. Die erste Übersicht kommt morgen um 7 Uhr, oder tippe auf ↻.');
    else {
      const neu = r.new_players || [];
      body = [
        el('div', { class: 'au-meta' }, 'Stand ' + stamp(r), el('a', { href: 'https://www.ligainsider.de/bundesliga/verletzte-und-gesperrte-spieler/', target: '_blank', rel: 'noopener' }, 'Ligainsider')),
        r.first_run ? el('p', { class: 'hint' }, 'Ab morgen früh siehst du hier, wer neu ausfällt.')
          : neu.length ? [r.summary ? el('p', { class: 'au-sum' }, r.summary) : null, neu.map(p => playerEl(el, p))]
          : el('p', { class: 'hint' }, 'Heute keine neuen Ausfälle.')
      ];
    }
    return el('section', { class: 'tile wide au' },
      el('div', { class: 'tile-head' }, ballIcon(), el('span', {}, 'Kickbase'), refreshBtn), body);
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
