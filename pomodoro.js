'use strict';
/* Pomodoro-Uhr im Lernplan: Lernphase, Pause, nach vier Runden eine lange Pause.
   Jede Lernphase zählt als Lernzeit für das gewählte Modul (Supabase-Tabelle study_sessions).
   Die laufende Uhr steht in localStorage und wird immer aus der Uhrzeit berechnet. Sie läuft
   deshalb auch nach einem Neuladen oder bei gesperrtem Handy richtig weiter.
   Lernzeiten kommen zuerst in eine Warteschlange auf dem Gerät und gehen ohne Netz nicht verloren.
   Aufruf aus app.js: OrganizerPomodoro.card(modulId) und OrganizerPomodoro.playButton(lerneinheit). */
(function () {
  const KEY = 'pomodoro', QKEY = 'pomodoroQueue';
  const MODES = {
    kurz: { label: '25 / 5', focus: 25, short: 5, long: 15 },
    lang: { label: '50 / 10', focus: 50, short: 10, long: 20 }
  };
  const ROUNDS = 4;
  const RELOAD_MS = 60000;
  const PAGE = 1000;
  const NS = 'http://www.w3.org/2000/svg';
  const R = 88, LEN = 2 * Math.PI * R;

  const P = { rows: [], loading: false, at: 0, node: null, moduleId: null, mini: null, audio: null };

  /* ---------- Speicher auf dem Gerät ---------- */
  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; }
  }
  function write(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* Speicher gesperrt */ }
  }
  // phase: idle | focus | break. Läuft die Uhr, gilt endAt, in der Pause gilt left (beides in ms).
  const FRESH = { phase: 'idle', running: false, mode: 'kurz', round: 0, moduleId: '', itemId: null, itemTitle: '' };
  let T = Object.assign({}, FRESH, read(KEY, {}));
  if (!MODES[T.mode]) T.mode = 'kurz';
  const save = () => write(KEY, T);

  /* ---------- Hilfen ---------- */
  const app = () => window.OrganizerApp;
  const modules = () => app().S.data.modules;
  const modById = id => modules().find(m => m.id === id);
  const pad = n => String(n).padStart(2, '0');
  const left = () => T.phase === 'idle' ? MODES[T.mode].focus * 60000 : Math.max(0, T.running ? T.endAt - Date.now() : T.left);
  const clock = ms => { const s = Math.ceil(ms / 1000); return pad(Math.floor(s / 60)) + ':' + pad(s % 60); };
  function fmtMin(min) {
    const h = Math.floor(min / 60), m = min % 60;
    return h ? h + ' Std.' + (m ? ' ' + m + ' Min.' : '') : m + ' Min.';
  }
  const PATHS = {
    play: '<path d="M8 5.5v13l10.5-6.5z"/>',
    pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
    timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4M9.5 2.5h5"/>',
    cup: '<path d="M5 9h12v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path d="M17 10.5h1.5a2.5 2.5 0 0 1 0 5H17M9 3v2.5M13 3v2.5"/>'
  };
  function icon(name, size) {
    const t = document.createElement('template');
    t.innerHTML = '<svg class="svg-ic" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PATHS[name] + '</svg>';
    return t.content.firstChild;
  }

  /* ---------- Lernzeiten laden und speichern ---------- */
  async function load() {
    if (!app() || !app().S.user || P.loading) return;
    P.loading = true;
    try {
      await flush();
      const rows = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await app().sb.from('study_sessions').select('id, module_id, started_at, minutes')
          .order('started_at', { ascending: false }).order('id').range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...data);
        if (data.length < PAGE) break;
      }
      P.rows = rows;
    } catch (e) {
      console.warn('Lernzeiten', e);
    } finally {
      P.loading = false; P.at = Date.now();
      redraw();
    }
  }
  async function flush() {
    for (const row of read(QKEY, [])) {
      // Gleiche id wird nur einmal gespeichert, auch wenn zwei Fenster offen sind
      const send = r => app().sb.from('study_sessions').upsert(r, { onConflict: 'id', ignoreDuplicates: true });
      let { error } = await send(row);
      // Modul oder Lerneinheit wurde inzwischen gelöscht: Zeit trotzdem behalten
      if (error && error.code === '23503') ({ error } = await send(Object.assign({}, row, { module_id: null, study_item_id: null })));
      if (error) throw error;
      write(QKEY, read(QKEY, []).filter(x => x.id !== row.id));
      if (!P.rows.some(x => x.id === row.id)) P.rows.push(row);
    }
  }
  function record(minutes) {
    if (minutes < 1) return;
    const q = read(QKEY, []);
    if (!q.some(x => x.id === T.sid) && !P.rows.some(x => x.id === T.sid)) {
      q.push({ id: T.sid, module_id: T.moduleId || null, study_item_id: T.itemId || null, started_at: new Date(T.startedAt).toISOString(), minutes });
      write(QKEY, q);
    }
    flush().catch(e => console.warn('Lernzeit wartet auf dem Gerät', e)).then(redraw);
  }
  function sessions() {
    const queued = read(QKEY, []).filter(q => !P.rows.some(r => r.id === q.id));
    return P.rows.concat(queued);
  }

  /* ---------- Ablauf ---------- */
  function begin(phase, minutes, startAt) {
    T.phase = phase; T.running = true;
    T.total = minutes * 60000; T.endAt = startAt + T.total; T.left = T.total;
    if (phase === 'focus') { T.sid = crypto.randomUUID(); T.startedAt = startAt; }
    save();
  }
  function start() {
    prepareAlerts();
    begin('focus', MODES[T.mode].focus, Date.now());
    changed();
  }
  function pause() { T.left = left(); T.running = false; save(); changed(); }
  function resume() { prepareAlerts(); T.endAt = Date.now() + T.left; T.running = true; save(); changed(); }
  function idle() { T.phase = 'idle'; T.running = false; save(); }
  function stop() {
    if (T.phase === 'focus') {
      const min = Math.floor((T.total - left()) / 60000);
      record(min);
      app().toast(min ? fmtMin(min) + ' Lernzeit gespeichert ✓' : 'Unter einer Minute, nicht gezählt.');
    }
    T.round = 0; T.itemId = null; T.itemTitle = '';
    idle(); changed();
  }
  function skipBreak() { start(); }
  function advance() {
    if (!T.running || T.endAt > Date.now()) return;
    const end = T.endAt, late = Date.now() - end > 60000;
    if (T.phase === 'focus') {
      const min = Math.round(T.total / 60000);
      record(min);
      T.round++;
      const long = T.round % ROUNDS === 0, len = MODES[T.mode][long ? 'long' : 'short'];
      begin('break', len, end);
      if (!late) alertUser('Lernphase geschafft', fmtMin(min) + ' gelernt. Jetzt ' + len + ' Minuten Pause.');
      if (T.endAt <= Date.now()) return advance();
    } else {
      if (T.round >= ROUNDS) T.round = 0;
      idle();
      if (!late) alertUser('Pause vorbei', 'Bereit für die nächste Runde?');
    }
    changed();
  }
  function useItem(s) {
    if (T.phase === 'focus') { app().toast('Die Uhr läuft schon. Beende sie zuerst.'); return; }
    T.itemId = s.id; T.itemTitle = s.title; T.moduleId = s.module_id || '';
    start();
    app().toast('Uhr läuft: ' + s.title);
    if (P.node && document.contains(P.node)) P.node.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* ---------- Ton und Hinweis ---------- */
  function prepareAlerts() {
    // Browser erlauben Ton nur nach einem Klick, deshalb hier vorbereiten
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC && !P.audio) P.audio = new AC();
      if (P.audio && P.audio.state === 'suspended') P.audio.resume();
    } catch (e) { /* kein Ton */ }
    try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission(); } catch (e) { /* nicht unterstützt */ }
  }
  function alertUser(title, text) {
    app().toast(title + '. ' + text, '', 7000);
    try {
      if (P.audio) [0, .28, .56].forEach((t, i) => {
        const o = P.audio.createOscillator(), g = P.audio.createGain(), at = P.audio.currentTime + t;
        o.frequency.value = [660, 784, 988][i];
        g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(.25, at + .03); g.gain.exponentialRampToValueAtTime(.0001, at + .5);
        o.connect(g); g.connect(P.audio.destination); o.start(at); o.stop(at + .55);
      });
    } catch (e) { /* kein Ton */ }
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) { /* egal */ }
    try { if (document.hidden && window.Notification && Notification.permission === 'granted') new Notification(title, { body: text, icon: 'icon-192.png', tag: 'pomodoro' }); } catch (e) { /* nicht unterstützt */ }
  }

  /* ---------- Karte ---------- */
  function ring() {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 200 200'); svg.setAttribute('aria-hidden', 'true');
    ['po-track', 'po-fill'].forEach(c => {
      const k = document.createElementNS(NS, 'circle');
      k.setAttribute('class', c); k.setAttribute('cx', 100); k.setAttribute('cy', 100); k.setAttribute('r', R);
      if (c === 'po-fill') k.setAttribute('stroke-dasharray', LEN);
      svg.append(k);
    });
    return svg;
  }
  const phaseText = () => T.phase === 'idle' ? 'Bereit' : !T.running ? 'Angehalten' : T.phase === 'focus' ? 'Lernen' : T.round >= ROUNDS ? 'Lange Pause' : 'Pause';
  function sums(list) {
    const day = new Date(); day.setHours(0, 0, 0, 0);
    const week = new Date(day); week.setDate(week.getDate() - (week.getDay() + 6) % 7);
    const sum = from => list.reduce((a, x) => a + (new Date(x.started_at) >= from ? x.minutes : 0), 0);
    return { day: sum(day), week: sum(week), all: sum(new Date(0)) };
  }
  function stats(el) {
    const all = sessions();
    const s = sums(P.moduleId ? all.filter(x => x.module_id === P.moduleId) : all);
    const box = (v, l) => el('div', {}, el('b', {}, fmtMin(v)), el('span', {}, l));
    const out = [el('div', { class: 'po-stats' }, box(s.day, 'heute'), box(s.week, 'diese Woche'), box(s.all, 'insgesamt'))];
    if (!P.moduleId && s.all) {
      const by = {};
      all.forEach(x => { const id = modById(x.module_id) ? x.module_id : ''; by[id] = (by[id] || 0) + x.minutes; });
      const list = Object.entries(by).sort((a, b) => b[1] - a[1]);
      out.push(el('div', { class: 'po-mods' }, el('div', { class: 'group-title' }, 'Mit der Uhr gelernt'), list.map(([id, min]) => {
        const m = modById(id), c = m ? m.color || '#6366f1' : '#9a9fb0';
        return el('div', { class: 'po-mod' },
          el('div', { class: 'lp-top' }, m ? el('span', { class: 'chip', style: '--c:' + c }, el('i'), m.name) : el('span', {}, 'Ohne Modul'),
            el('span', { class: 'spacer' }), el('span', { class: 'lp-h' }, fmtMin(min))),
          el('div', { class: 'progress' }, el('div', { style: 'width:' + Math.round(min / list[0][1] * 100) + '%;background:' + c })));
      })));
    }
    return out;
  }
  function build() {
    const el = app().el, isIdle = T.phase === 'idle';
    const m = modById(T.moduleId);
    const select = el('select', { 'aria-label': 'Modul', disabled: T.phase === 'focus', onchange: e => {
      T.moduleId = e.target.value; T.itemId = null; T.itemTitle = ''; save(); e.target.blur(); redraw();
    } }, el('option', { value: '' }, 'Kein Modul'),
      modules().slice().sort((a, b) => a.name.localeCompare(b.name)).map(x => el('option', { value: x.id }, x.name)));
    select.value = m ? m.id : '';
    const buttons = isIdle
      ? [el('button', { class: 'btn', onclick: start }, icon('play', 17), T.round ? 'Nächste Runde' : 'Starten')]
      : [T.running ? el('button', { class: 'btn', onclick: pause }, icon('pause', 17), 'Anhalten') : el('button', { class: 'btn', onclick: resume }, icon('play', 17), 'Weiter'),
        T.phase === 'break' ? el('button', { class: 'ghost', onclick: skipBreak }, 'Pause überspringen') : null,
        el('button', { class: 'ghost', onclick: stop }, 'Beenden')];
    return el('section', { class: 'card po po-' + T.phase, style: m ? '--mc:' + (m.color || '#6366f1') : '' },
      el('div', { class: 'card-head' }, el('h2', {}, 'Pomodoro-Uhr'),
        el('div', { class: 'po-rounds', role: 'img', 'aria-label': 'Runde ' + T.round + ' von ' + ROUNDS, title: T.round + ' von ' + ROUNDS + ' Runden' },
          Array.from({ length: ROUNDS }, (_, i) => el('i', { class: i < T.round ? 'on' : '' })))),
      el('div', { class: 'po-body' },
        el('div', { class: 'po-ring' }, ring(), el('div', { class: 'po-mid' },
          el('b', { class: 'po-time', role: 'timer' }), el('span', {}, phaseText()))),
        el('div', { class: 'po-side' },
          T.itemTitle ? el('div', { class: 'po-item' }, T.itemTitle) : null,
          select,
          isIdle ? el('div', { class: 'seg po-seg', role: 'group', 'aria-label': 'Lernen und Pause in Minuten' }, Object.entries(MODES).map(([id, x]) =>
            el('button', { class: id === T.mode ? 'on' : '', 'aria-pressed': String(id === T.mode), title: x.focus + ' Minuten lernen, ' + x.short + ' Minuten Pause', onclick: () => { T.mode = id; save(); redraw(); } }, x.label))) : null,
          el('div', { class: 'po-btns' }, buttons))),
      stats(el));
  }
  function paint() {
    const ms = left(), shown = P.node && document.contains(P.node);
    if (shown) {
      P.node.querySelector('.po-time').textContent = clock(ms);
      P.node.querySelector('.po-fill').setAttribute('stroke-dashoffset', LEN * (T.phase === 'idle' ? 0 : 1 - ms / T.total));
    }
    paintMini(ms, shown);
  }
  function redraw() {
    if (P.node && document.contains(P.node) && !P.node.contains(document.activeElement && document.activeElement.tagName === 'SELECT' ? document.activeElement : null)) {
      const n = build(); P.node.replaceWith(n); P.node = n;
    }
    paint();
  }
  const changed = redraw;

  /* ---------- Kleine Uhr auf den anderen Seiten ---------- */
  function paintMini(ms, shown) {
    const show = T.phase !== 'idle' && !shown && app() && app().S.user && document.querySelector('.shell');
    if (!show) { if (P.mini) { P.mini.remove(); P.mini = null; } return; }
    if (!P.mini) {
      P.mini = app().el('a', { class: 'po-mini', href: '#lernplan', 'aria-label': 'Zur Pomodoro-Uhr' });
      document.body.append(P.mini);
    }
    const look = T.phase + T.running;
    if (P.mini.dataset.look !== look) {
      P.mini.dataset.look = look;
      P.mini.replaceChildren(icon(!T.running ? 'pause' : T.phase === 'break' ? 'cup' : 'timer', 17), app().el('b', {}));
    }
    P.mini.lastChild.textContent = clock(ms);
  }

  /* ---------- Anbindung an app.js ---------- */
  function card(moduleId) {
    if (!app()) return null;
    P.moduleId = moduleId || null;
    if (moduleId && T.phase === 'idle' && T.moduleId !== moduleId) { T.moduleId = moduleId; T.itemId = null; T.itemTitle = ''; save(); }
    P.node = build();
    setTimeout(paint, 0);
    if (!P.loading && Date.now() - P.at > RELOAD_MS) setTimeout(load, 0);
    return P.node;
  }
  function playButton(s) {
    if (!app() || s.done) return null;
    return app().el('button', { class: 'ghost small po-play', title: 'Mit der Pomodoro-Uhr lernen', 'aria-label': 'Pomodoro-Uhr starten: ' + s.title, onclick: () => useItem(s) }, icon('play', 15));
  }
  function tick() {
    if (!app() || !app().S.user) { if (P.mini) paintMini(0, false); return; }
    advance();
    paint();
  }
  setInterval(tick, 500);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    tick();
    if (P.node && document.contains(P.node)) load();
  });
  window.addEventListener('online', () => { if (app() && app().S.user) flush().then(redraw, () => {}); });
  window.addEventListener('storage', e => { if (e.key === KEY) { T = Object.assign({}, FRESH, read(KEY, {})); if (app()) redraw(); } });

  window.OrganizerPomodoro = { card, playButton };
})();
