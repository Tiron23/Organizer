'use strict';
/* Kachel „Gesundheit“ auf der Heute-Seite mit Tages-Score aus Schlaf, Schritten, Training und Essen.
   Schritte, Schlaf, Ruhepuls, Herzfrequenzvariabilität und Gewicht kommen aus Health Connect (dort legt Google Health sie ab),
   gelesen vom Android-Plugin "OrganizerHealth" (HealthPlugin.java). Die Werte bleiben auf dem Handy, nichts davon geht in die Datenbank.
   Umgekehrt schreibt sync() Essen und Trainings der letzten 30 Tage nach Health Connect. Für den Score zählen Essen und Training
   nur aus der eigenen Datenbank, zurückgelesen werden sie nie, also zählt nichts doppelt.
   Im Browser und in älteren APKs ohne das Plugin erscheint die Kachel nicht. */
(function () {
  const RELOAD_MS = 60000;
  // Ziele und Gewichte des Scores. Fehlt ein Teil (kein Wert, kein Ziel), zählen nur die übrigen, im gleichen Verhältnis.
  const GOAL = { steps: 8000, sleepMin: 7 * 60, workouts: 3 };
  const SYNC_DAYS = 30, ROWS = 1000;
  const PARTS = { sleep: 30, steps: 25, training: 20, food: 25 };
  const H = { user: null, status: null, data: null, workouts: null, error: null, loading: false, at: 0, info: false, denied: 0, syncError: false };

  const app = () => window.OrganizerApp;
  const el = (...a) => app().el(...a);
  const icon = (...a) => app().icon(...a);
  const fmt = (n, d) => Number(n).toLocaleString('de-DE', { maximumFractionDigits: d || 0 });
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const hours = m => Math.floor(m / 60) + ' Std ' + pad(Math.round(m) % 60) + ' Min';
  const clamp = n => Math.max(0, Math.min(1, n));
  function plugin() {
    const Cap = window.Capacitor;
    if (!Cap || !Cap.isNativePlatform || !Cap.isNativePlatform() || !Cap.Plugins) return null;
    return (Cap.PluginHeaders || []).some(x => x.name === 'OrganizerHealth') ? Cap.Plugins.OrganizerHealth : null;
  }

  /* ---------- Score ---------- */
  // Schlaf: ab 7 Stunden voll, darunter abnehmend bis 0 bei 3 Stunden
  const sleepPart = min => clamp((min - 180) / (GOAL.sleepMin - 180));
  // Essen: bis 90 % des Tagesziels ansteigend, bis 10 % darüber voll, danach abnehmend bis 0 bei 60 % darüber
  const foodPart = (kcal, goal) => { const q = kcal / goal; return q <= 1 ? clamp(q / .9) : clamp(1 - (q - 1.1) / .5); };
  // v: { sleepMin, steps, trainedToday, workouts (Trainings der letzten 7 Tage), kcal, goal }, fehlende Werte = null
  function score(v) {
    const p = {
      sleep: v.sleepMin == null ? null : sleepPart(v.sleepMin),
      steps: v.steps == null ? null : clamp(v.steps / GOAL.steps),
      // Ruhetage kosten nichts, solange in den letzten 7 Tagen genug trainiert wurde
      training: v.workouts == null ? null : v.trainedToday ? 1 : clamp(v.workouts / GOAL.workouts),
      food: !v.goal || !v.kcal ? null : foodPart(v.kcal, v.goal)
    };
    const used = Object.keys(PARTS).filter(k => p[k] != null);
    const weight = used.reduce((a, k) => a + PARTS[k], 0);
    // Ohne Schlaf und Schritte wäre es kein Gesundheits-Score, ein einzelner Teil sagt zu wenig
    const total = (p.sleep == null && p.steps == null) || used.length < 2 ? null
      : Math.round(used.reduce((a, k) => a + PARTS[k] * p[k], 0) / weight * 100);
    return { total, parts: p };
  }

  /* ---------- Laden ---------- */
  async function load() {
    const P = plugin(), user = app().S.user;
    if (!P || !user || H.loading) return;
    H.loading = true;
    try {
      H.status = await P.status();
      const any = Object.values(H.status.granted).some(Boolean);
      if (any) {
        const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - 6);
        const [data, w] = await Promise.all([P.read(),
          app().sb.from('workouts').select('started_at').gte('started_at', from.toISOString())]);
        if (app().S.user !== user) return; // inzwischen abgemeldet
        H.data = data;
        if (w.error) console.warn('Gesundheit, Trainings', w.error); else H.workouts = w.data.map(x => ymd(new Date(x.started_at)));
        const bad = Object.entries(data.errors || {});
        if (bad.length) console.warn('Health Connect', data.errors);
        H.error = bad.length ? 'Einige Werte ließen sich nicht lesen.' : null;
      } else H.data = null;
    } catch (e) {
      console.warn('Gesundheit', e);
      H.error = 'Die Gesundheitsdaten lassen sich gerade nicht lesen.';
    } finally {
      H.loading = false; H.at = Date.now();
      redraw();
      sync();
    }
  }
  /* ---------- Essen und Trainings an Health Connect ---------- */
  const at = (day, hour) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, hour).getTime(); };
  const HOURS = { fruehstueck: 8, mittag: 13, abend: 19, snack: 16 };
  // Uhrzeit: am selben Tag eingetragen gilt der Zeitpunkt des Eintrags, sonst eine übliche Zeit für die Mahlzeit
  function foodItem(r) {
    const made = new Date(r.created_at), end = ymd(made) === r.day ? made.getTime() : at(r.day, HOURS[r.meal] || 12);
    return { id: r.id, start: end - 60000, end, name: r.name, meal: r.meal, kcal: Number(r.kcal), protein: Number(r.protein), carbs: Number(r.carbs), fat: Number(r.fat) };
  }
  function workoutItem(w) {
    const start = new Date(w.started_at).getTime(), list = (w.exercises || []).filter(x => x.sets && x.sets.length);
    return { id: w.id, start, end: start + w.duration_min * 60000, name: w.name, strength: list.some(x => x.sets.some(s => s.reps != null)),
      notes: list.map(x => x.name + ': ' + x.sets.length + (x.sets.length === 1 ? ' Satz' : ' Sätze')).join(', ') };
  }
  let syncing = false, again = false, timer = null;
  async function sync() {
    const P = plugin(), user = app().S.user, g = H.status && H.status.granted;
    if (!P || !user || !g || !(g.writeFood || g.writeWorkouts)) return;
    if (syncing) { again = true; return; }
    syncing = true;
    const before = H.syncError;
    try {
      const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - SYNC_DAYS + 1);
      const [f, w] = await Promise.all([
        app().sb.from('food_entries').select('id, day, meal, name, kcal, protein, carbs, fat, created_at').gte('day', ymd(from)).limit(ROWS),
        app().sb.from('workouts').select('id, name, started_at, duration_min, exercises').gte('started_at', from.toISOString()).limit(ROWS)
      ]);
      if (f.error || w.error) throw f.error || w.error;
      if (app().S.user !== user) return;
      // Eine abgeschnittene Liste sähe aus, als wären Einträge gelöscht worden
      if (f.data.length === ROWS || w.data.length === ROWS) throw new Error('zu viele Einträge');
      const now = Date.now();
      await P.sync({ from: from.getTime(), food: f.data.map(foodItem).filter(x => x.start < now),
        // Ohne Dauer (Beenden vergessen) gäbe es nur ein erfundenes Ende, solche Trainings bleiben draußen
        workouts: w.data.filter(x => x.duration_min > 0).map(workoutItem).filter(x => x.start < now) });
      H.syncError = false;
    } catch (e) {
      console.warn('Health Connect, Schreiben', e);
      H.syncError = true;
    } finally {
      syncing = false;
      if (H.syncError !== before) redraw();
      if (again) { again = false; sync(); }
    }
  }
  // Aufruf aus essen.js und training.js nach jeder Änderung
  async function changed() {
    const P = plugin();
    if (!P) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { if (!H.status) H.status = await P.status(); } catch (e) { return; }
      H.at = 0; // die Kachel zeigt beim nächsten Öffnen von Heute auch das neue Training
      sync();
    }, 1000);
  }

  function redraw() { if (app().S.user && app().S.view === 'heute') app().render(); }
  async function connect() {
    try {
      const before = JSON.stringify(H.status && H.status.granted);
      const s = await plugin().connect();
      // Nach zweimal Ablehnen zeigt Android die Freigabe nicht mehr, dann führt nur noch die Einstellungsseite weiter
      if (JSON.stringify(s.granted) !== before) H.denied = 0;
      else if (++H.denied > 1) await plugin().openSettings();
    } catch (e) { app().fail(e); }
    H.at = 0; load();
  }

  /* ---------- Darstellung ---------- */
  function ring(total) {
    const t = document.createElement('template'), len = 2 * Math.PI * 42;
    t.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="gs-bg" cx="50" cy="50" r="42"/>' + (total ? '<circle class="gs-fg" cx="50" cy="50" r="42" transform="rotate(-90 50 50)" stroke-dasharray="' + (len * total / 100) + ' ' + len + '"/>' : '') + '</svg>';
    return el('div', { class: 'gs-ring', role: 'img', 'aria-label': total == null ? 'Noch kein Score' : 'Tages-Score ' + total + ' von 100' }, t.content.firstChild, el('b', {}, total == null ? '–' : total));
  }
  function row(label, value, part, href) {
    const kids = [el('span', {}, label), el('b', {}, value),
      el('div', { class: 'progress' }, el('div', { style: 'width:' + Math.round((part || 0) * 100) + '%' }))];
    return el(href ? 'a' : 'div', { class: 'gs-row' + (part == null ? ' off' : ''), href: href || null }, kids);
  }
  // Wert mit Vergleich zum eigenen Schnitt, Abweichungen unter limit gelten als normal
  function compare(value, avg, limit) {
    if (avg == null) return '';
    const diff = value - avg;
    return Math.abs(diff) < limit ? ' (wie üblich)' : ' (' + Math.abs(diff) + (diff > 0 ? ' über' : ' unter') + ' deinem Schnitt)';
  }
  const STAGES = [['deep', 'Tief'], ['rem', 'REM'], ['light', 'Leicht'], ['awake', 'Wach']];
  function stages(s) {
    const list = STAGES.filter(([k]) => s[k] > 0);
    return el('div', { class: 'gs-stages' },
      el('div', { class: 'gs-sbar', 'aria-hidden': 'true' }, list.map(([k]) => el('i', { class: 's-' + k, style: 'flex-grow:' + s[k] }))),
      el('div', { class: 'gs-legend' }, list.map(([k, l]) => el('span', {}, el('i', { class: 's-' + k }), l + ' ', el('b', {}, s[k] < 60 ? s[k] + ' Min' : Math.floor(s[k] / 60) + ':' + pad(s[k] % 60) + ' Std')))));
  }
  function body() {
    const s = H.status, link = (text, fn) => el('button', { type: 'button', class: 'link', onclick: fn }, text);
    if (!s) return el('p', { class: 'hint' }, H.error || 'Lade …');
    if (!s.supported) return el('p', { class: 'hint' }, 'Dafür braucht dein Handy Android 14 oder neuer.');
    if (!H.data) return [el('p', { class: 'hint' }, H.error || 'Zeigt deine Werte aus Google Health und deinen Tages-Score. Dein Essen und deine Trainings gehen auf Wunsch auch an Google Health.'),
      el('button', { class: 'pill-btn', onclick: connect }, 'Verbinden')];
    const d = H.data, today = app().todayS(), g = s.granted;
    const fresh = d.day === today; // über Mitternacht offen geblieben: Werte von gestern nicht als heutige zeigen
    const food = window.OrganizerEssen && window.OrganizerEssen.today ? window.OrganizerEssen.today() : null;
    const v = {
      sleepMin: fresh ? d.sleepMin : null, steps: fresh ? d.steps : null,
      workouts: H.workouts && new Set(H.workouts).size, trainedToday: !!H.workouts && H.workouts.includes(today),
      kcal: food && food.kcal, goal: food && food.goal
    };
    const r = score(v), p = r.parts, none = k => g[k] ? 'keine Daten' : 'nicht freigegeben';
    const extra = [d.resting != null ? 'Ruhepuls ' + d.resting + compare(d.resting, d.restingAvg, 3) : null,
      fresh && d.hrv != null ? 'Herzfrequenzvariabilität ' + d.hrv + ' ms' + compare(d.hrv, d.hrvAvg, Math.max(5, (d.hrvAvg || 0) * .15)) : null, d.weight != null ? 'Gewicht ' + fmt(d.weight, 1) + ' kg' : null].filter(Boolean);
    return [
      el('div', { class: 'gs-main' }, ring(r.total), el('div', { class: 'gs-rows' },
        row('Schlaf', v.sleepMin == null ? none('sleep') : hours(v.sleepMin), p.sleep),
        row('Schritte', v.steps == null ? none('steps') : fmt(v.steps) + ' von ' + fmt(GOAL.steps), p.steps),
        row('Training', v.workouts == null ? '–' : v.trainedToday ? 'heute trainiert' : v.workouts + (v.workouts === 1 ? ' Tag' : ' Tage') + ' in 7 Tagen', p.training, '#training'),
        row('Essen', !food ? '–' : !food.goal ? 'Tagesziel fehlt' : !food.kcal ? 'noch nichts eingetragen' : fmt(food.kcal) + ' von ' + fmt(food.goal) + ' kcal', p.food, '#essen'))),
      fresh && d.stages ? stages(d.stages) : null,
      extra.length ? el('p', { class: 'gs-extra' }, extra.map(x => el('span', {}, x))) : null,
      H.syncError ? el('p', { class: 'hint' }, 'Essen und Trainings kamen gerade nicht bei Health Connect an. Der nächste Versuch läuft von selbst.') : null,
      H.error ? el('p', { class: 'hint' }, H.error) : null,
      el('div', { class: 'gs-foot' }, link(H.info ? 'Erklärung schließen' : 'Wie entsteht der Score?', () => { H.info = !H.info; app().render(); }),
        Object.values(g).every(Boolean) ? null : link('Mehr freigeben', connect)),
      H.info ? el('p', { class: 'gs-info' }, 'Volle Punkte gibt es für 7 Stunden Schlaf (' + PARTS.sleep + '), ' + fmt(GOAL.steps) + ' Schritte (' + PARTS.steps
        + '), ein Training heute oder ' + GOAL.workouts + ' Trainingstage in 7 Tagen (' + PARTS.training + ') und dein erreichtes Kalorienziel (' + PARTS.food
        + '). Was fehlt, zählt nicht mit. Der Score wächst über den Tag.') : null
    ];
  }
  function tile() {
    if (!plugin()) return null;
    if (H.user !== app().S.user.id) Object.assign(H, { user: app().S.user.id, status: null, data: null, workouts: null, error: null, at: 0, info: false });
    if (!H.loading && Date.now() - H.at > RELOAD_MS) setTimeout(load, 0);
    return el('section', { class: 'tile gs-tile' }, el('div', { class: 'tile-head' }, icon('heart', 15), el('span', {}, 'Gesundheit')), body());
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && app() && app().S.user && H.user) load(); });

  window.OrganizerGesundheit = { tile, score, changed };
})();
