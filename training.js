'use strict';
/* Trainingsbereich (#training), Ablauf wie in der App Strong: Vorlage wählen, Sätze eintragen und abhaken, Gesamtzeit und Pause laufen mit.
   Supabase-Tabellen:
   - workouts: eine Zeile pro Training. exercises = [{ name, note, pic, sets: [{ kg, reps, km, sec, rpe, type }] }],
     type: w Aufwärmen, d Dropsatz, f bis Muskelversagen. Gewichte immer in kg, negativ = Unterstützung (z. B. Klimmzugmaschine).
   - workout_templates: Vorlagen, exercises = [{ name, pic, sets: Anzahl }].
   pic ist die id eines selbst gewählten Bildes, sonst gilt das Bild aus der Übungsliste.
   Eine Übung wird über ihren Namen wiedererkannt, daraus kommen „Letztes Mal“, Bestwert und Verlauf.
   uebungen.json und Ordner uebungen/: Übungsliste mit Bildern von RepDB (repdb.co), kostenlos nur mit sichtbarem Link in der App
   (steht unten auf der Seite) und nur zur Nutzung in der App. Je [id, deutsch, englisch, Muskelgruppe, Gerät, Anzahl Bilder, Namen in Tims Strong-Datei].
   Bilder: uebungen/<id>-1.webp (Start) und <id>-2.webp (Endposition), bei einer einzigen Haltung nur -1.
   Das laufende Training liegt in localStorage, bis es gespeichert ist, damit nichts verloren geht.
   Aufruf aus app.js: OrganizerTraining.view() */
(function () {
  const DKEY = 'trainingDraft', RKEY = 'trainingRest', COLS_DB = 'id, name, started_at, duration_min, notes, exercises, import_key', MAX_MIN = 360, PAGE = 1000, RELOAD_MS = 60000, SHOW = 30;
  const W = { rows: [], tpl: [], tplEdit: null, lib: null, pics: new Map(), own: new Map(), libBusy: false, audio: null, at: 0, loading: false, loaded: false, error: false, tab: 'verlauf', open: null, ex: null, q: '', limit: SHOW, node: null };

  const app = () => window.OrganizerApp;
  const el = (...a) => app().el(...a);
  const icon = (...a) => app().icon(...a);
  const num = v => { const n = parseFloat(String(v == null ? '' : v).trim().replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const pos = v => { const n = num(v); return n != null && n >= 0 ? n : null; };
  const de = (n, d) => Number(n).toLocaleString('de-DE', { maximumFractionDigits: d == null ? 2 : d });
  const key = s => String(s).trim().toLowerCase();
  const pad = n => String(n).padStart(2, '0');
  const plural = (n, one, many) => de(n) + ' ' + (n === 1 ? one : many);

  /* ---------- Laufendes Training auf dem Gerät ---------- */
  let D = null;
  try { D = JSON.parse(localStorage.getItem(DKEY)); } catch (e) { /* leer oder gesperrt */ }
  function keep() {
    try { if (D) localStorage.setItem(DKEY, JSON.stringify(D)); else localStorage.removeItem(DKEY); } catch (e) { /* Speicher gesperrt */ }
  }

  /* ---------- Übungsliste und Bilder ---------- */
  async function loadLib() {
    if (W.lib || W.libBusy) return;
    W.libBusy = true;
    try {
      const r = await fetch('uebungen.json?v=1');
      if (!r.ok) throw new Error(r.status);
      W.lib = await r.json();
      W.lib.forEach(x => [x[1], x[2], ...(x[6] || [])].forEach(n => W.pics.set(key(n), x)));
      redraw();
    } catch (e) { console.warn('Übungsliste', e); } finally { W.libBusy = false; }
  }
  // Selbst gewählte Bilder: Vorlagen zuerst, dann das jüngste Training
  function indexPics() {
    W.own = new Map();
    [...W.tpl, ...W.rows].forEach(r => r.exercises.forEach(x => { if (x.pic && !W.own.has(key(x.name))) W.own.set(key(x.name), x.pic); }));
  }
  const pic = (name, id) => { const own = id || W.own.get(key(name)); return own && (W.lib || []).find(x => x[0] === own) || W.pics.get(key(name)); };
  const img = (x, i, lazy) => el('img', { src: 'uebungen/' + x[0] + '-' + i + '.webp', alt: '', width: 320, height: 320, loading: lazy ? 'lazy' : null, onerror: e => { e.target.style.visibility = 'hidden'; } });
  // Start und Endposition wechseln sich ab, das sieht aus wie eine einfache Bewegung
  const motion = x => el('figure', { class: 'tr-fig' }, el('div', { class: 'tr-mo' + (x[5] === 2 ? ' two' : ''), role: 'img', 'aria-label': 'So geht die Übung: ' + x[1] }, img(x, 1), x[5] === 2 ? img(x, 2) : null),
    el('figcaption', {}, x[1] + ' · ' + x[3] + ' · ' + x[4]));
  function thumb(name, id) {
    const x = pic(name, id);
    return x ? el('button', { type: 'button', class: 'tr-th', 'aria-label': 'Bild zu ' + name + ' ansehen', onclick: e => { e.stopPropagation(); showPic(name, x); } }, img(x, 1, true)) : null;
  }
  function showPic(name, x) {
    const bg = el('div', { class: 'modal-bg tr-top', onclick: e => { if (e.target === bg) close(); } }, el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': name },
      el('div', { class: 'card-head' }, el('h2', {}, name), el('button', { type: 'button', class: 'tr-x', 'aria-label': 'Schließen', onclick: () => close() }, icon('x', 18))), motion(x)));
    const onKey = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
    function close() { document.removeEventListener('keydown', onKey, true); bg.remove(); }
    document.addEventListener('keydown', onKey, true);
    document.body.append(bg);
  }

  /* ---------- Laden ---------- */
  async function load() {
    if (W.loading || !app().S.user) return;
    W.loading = true;
    try {
      const tpl = await app().sb.from('workout_templates').select('id, name, exercises, position').order('position').order('created_at');
      if (tpl.error) throw tpl.error;
      const rows = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await app().sb.from('workouts').select(COLS_DB)
          .order('started_at', { ascending: false }).order('id').range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...data);
        if (data.length < PAGE) break;
      }
      W.rows = rows; W.tpl = tpl.data; indexPics(); prefill(); W.loaded = true; W.error = false;
    } catch (e) {
      console.warn('Trainings', e); W.error = true;
    } finally {
      W.loading = false; W.at = Date.now(); redraw();
    }
  }
  function redraw() {
    if (!W.node || !document.contains(W.node)) return;
    const a = document.activeElement;
    if (a && W.node.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return; // beim Tippen nicht stören
    draw();
  }
  function draw() { const n = build(); W.node.replaceWith(n); W.node = n; }
  function go(patch) { Object.assign(W, patch); draw(); window.scrollTo(0, 0); }

  /* ---------- Auswertung ---------- */
  const work = s => s.type !== 'w';
  function sums(w) {
    let sets = 0, kg = 0;
    w.exercises.forEach(x => x.sets.forEach(s => { if (work(s)) { sets++; kg += Math.max(0, s.kg || 0) * (s.reps || 0); } }));
    return { sets, kg };
  }
  function time(sec) {
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = Math.round(sec % 60);
    return h ? h + ':' + pad(m) + ':' + pad(s) + ' Std.' : m + ':' + pad(s) + ' Min.';
  }
  function setText(s) {
    const p = [];
    if (s.kg) p.push(de(s.kg) + '\u00a0kg' + (s.reps != null ? '\u00a0×\u00a0' + de(s.reps) : ''));
    else if (s.reps != null) p.push(de(s.reps) + ' Wdh.');
    if (s.km) p.push(de(s.km) + ' km');
    if (s.sec) p.push(time(s.sec));
    return p.join(', ') || 'leer';
  }
  const better = (a, b) => !b || (a.kg || 0) > (b.kg || 0) || ((a.kg || 0) === (b.kg || 0) &&
    ((a.reps || 0) > (b.reps || 0) || ((a.reps || 0) === (b.reps || 0) && ((a.km || 0) > (b.km || 0) || ((a.km || 0) === (b.km || 0) && (a.sec || 0) > (b.sec || 0))))));
  const bestOf = sets => sets.filter(work).reduce((b, s) => better(s, b) ? s : b, null);
  function exercises() {
    const by = new Map();
    W.rows.forEach(w => w.exercises.forEach(x => {
      const k = key(x.name);
      if (!by.has(k)) by.set(k, { name: x.name, list: [], best: null }); // neueste zuerst, also gilt die jüngste Schreibweise
      const e = by.get(k), b = bestOf(x.sets);
      e.list.push({ w, x });
      if (b && better(b, e.best)) e.best = b;
    }));
    return [...by.values()];
  }
  function lastSets(name) {
    for (const w of W.rows) {
      if (D && w.id === D.id) continue;
      const x = w.exercises.find(y => key(y.name) === key(name));
      if (x) return x.sets;
    }
    return null;
  }
  const day = (iso, long) => new Date(iso).toLocaleDateString('de-DE', long
    ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' });

  /* ---------- Training eintragen ---------- */
  const isTimed = sets => sets.length > 0 && sets.every(s => s.reps == null && !s.kg && (s.km || s.sec));
  const localInput = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  function busy() {
    if (!D) return false;
    app().toast('Beende zuerst das Training, das noch offen ist.');
    go({ open: null, ex: null });
    return true;
  }
  // Die Werte vom letzten Mal stehen schon in den Feldern. Geschafft (und gespeichert) ist ein Satz erst mit Haken.
  const str = v => v == null ? '' : String(v).replace('.', ',');
  const values = s => ({ kg: str(s.kg), reps: str(s.reps), km: str(s.km), min: s.sec ? str(Math.round(s.sec / 60 * 100) / 100) : '', sec: s.sec });
  const FIELDS = ['kg', 'reps', 'km', 'min'];
  const plan = (last, i) => { const s = last[i] || last[last.length - 1] || {}; return Object.assign(values(s), { type: last[i] && s.type || '', done: false }); };
  // Das Training lief schon, bevor es frühere Werte gab (z. B. vor dem Übernehmen aus Strong): leere Sätze nachfüllen
  function prefill() {
    if (!D || !D.isNew) return;
    D.ex.forEach(x => {
      if (x.last.length || !(x.last = lastSets(x.name) || []).length) return;
      if (x.sets.every(s => !s.done && FIELDS.every(k => !s[k]))) { x.timed = isTimed(x.last); x.sets.forEach((s, i) => Object.assign(s, plan(x.last, i))); }
    });
    keep();
  }
  function draftExercise(name, count) {
    const last = lastSets(name) || [];
    return { name, pic: W.own.get(key(name)), note: '', timed: isTimed(last), last, sets: Array.from({ length: count || last.length || 2 }, (_, i) => plan(last, i)) };
  }
  // from: Vorlage oder früheres Training
  function start(from) {
    if (busy()) return;
    D = { id: crypto.randomUUID(), isNew: true, name: from ? from.name : 'Training', start: new Date().toISOString(), duration: '', notes: '',
      ex: from ? from.exercises.map(x => draftExercise(x.name, Array.isArray(x.sets) ? x.sets.length : x.sets)) : [] };
    keep(); go({ open: null, ex: null, tplEdit: null });
  }
  function edit(w) {
    if (busy()) return;
    D = { id: w.id, isNew: false, name: w.name, start: w.started_at, duration: str(w.duration_min), notes: w.notes || '',
      ex: w.exercises.map(x => ({ name: x.name, pic: x.pic, note: x.note || '', timed: isTimed(x.sets), last: [],
        sets: x.sets.map(s => Object.assign(values(s), { type: s.type || '', rpe: s.rpe, done: true })) })) };
    keep(); go({ open: null, ex: null });
  }
  function result() {
    return D.ex.map(x => ({ name: x.name, pic: x.pic || undefined, note: x.note.trim() || undefined, sets: x.sets.filter(s => s.done || !D.isNew).map(s => {
      const min = pos(s.min), o = { kg: num(s.kg), reps: pos(s.reps), km: pos(s.km), sec: min == null ? null : Math.round(min * 60) };
      // Unveränderte Zeit nicht durch das Runden auf Minuten verfälschen
      if (s.sec && min != null && Math.abs(min * 60 - s.sec) < 1) o.sec = s.sec;
      const out = {};
      Object.keys(o).forEach(k => { if (o[k] != null) out[k] = o[k]; });
      if (!Object.keys(out).length) return null;
      if (s.type) out.type = s.type;
      if (s.rpe) out.rpe = s.rpe;
      return out;
    }).filter(Boolean) })).filter(x => x.sets.length || x.note);
  }
  async function finish(btn) {
    const ex = result();
    if (!ex.some(x => x.sets.length)) { app().toast(D.isNew ? 'Noch kein Satz abgehakt.' : 'Noch kein Satz eingetragen.'); return; }
    const open = D.isNew ? D.ex.flatMap(x => x.sets).filter(s => !s.done && FIELDS.some(k => s[k])).length : 0;
    if (open && !confirm((open === 1 ? '1 Satz ist' : open + ' Sätze sind') + ' nicht abgehakt und ' + (open === 1 ? 'wird' : 'werden') + ' nicht gespeichert. Training beenden?')) return;
    // Über sechs Stunden wurde das Beenden vergessen, dann lieber keine Dauer als eine falsche
    const ran = Math.max(1, Math.round((Date.now() - new Date(D.start)) / 60000)), typed = pos(D.duration);
    const row = { id: D.id, name: D.name.trim() || 'Training', started_at: D.start, notes: D.notes.trim() || null, exercises: ex,
      duration_min: D.isNew ? (ran > MAX_MIN ? null : ran) : typed == null ? null : Math.min(1440, Math.round(typed)) };
    btn.disabled = true;
    let res;
    try {
      const t = app().sb.from('workouts');
      res = D.isNew ? await t.upsert(row, { onConflict: 'id' }).select(COLS_DB).single() : await t.update(row).eq('id', D.id).select(COLS_DB).single();
    } catch (e) { res = { error: e }; }
    if (res.error) {
      console.error(res.error); btn.disabled = false;
      app().toast('Nicht gespeichert. Dein Training bleibt auf dem Gerät, versuch es gleich noch einmal.', 'error', 6000);
      return;
    }
    W.rows = W.rows.filter(r => r.id !== row.id).concat(res.data).sort((a, b) => new Date(b.started_at) - new Date(a.started_at));
    indexPics(); D = null; keep();
    if (window.OrganizerGesundheit) window.OrganizerGesundheit.changed();
    app().toast('Training gespeichert ✓');
    go({ open: row.id });
  }
  function discard() {
    if (!confirm(D.isNew ? 'Dieses Training wirklich verwerfen?' : 'Änderungen verwerfen?')) return;
    D = null; keep(); go({});
  }
  function field(o, k, attrs, after) {
    return el('input', Object.assign({ type: 'text', value: o[k], oninput: e => { o[k] = e.target.value; keep(); if (after) after(); } }, attrs));
  }
  function setRow(x, s, i) {
    const last = x.last[i] || {};
    const prev = x.last[i] ? setText(last).replace(/\u00a0kg| Wdh\./, '') : '–';
    const keys = x.timed ? ['km', 'min'] : ['kg', 'reps'];
    const labels = { kg: 'Gewicht in kg', reps: 'Wiederholungen', km: 'Strecke in km', min: 'Zeit in Minuten' };
    const n = x.sets.slice(0, i + 1).filter(y => y.type !== 'w').length;
    // Zuletzt stehen die Wiederholungen (oder Minuten) fest: Satz gilt als geschafft und die Pause startet.
    // Nur ein geändertes Gewicht hakt noch nichts ab, der Satz kommt ja erst. Ohne Neuaufbau, damit der nächste Tipp sitzt.
    const filled = k => {
      if (s.done || !D.isNew || k !== keys[1] || !keys.every(k => num(s[k]) != null)) return;
      s.done = true; startRest(); keep(); paint();
      row.classList.add('done'); row.querySelector('.tr-ok').setAttribute('aria-pressed', 'true');
    };
    const row = el('div', { class: 'tr-set' + (s.done ? ' done' : '') },
      el('button', { type: 'button', class: 'tr-no' + (s.type === 'w' ? ' warm' : ''), title: 'Antippen: Aufwärmsatz an oder aus', 'aria-label': s.type === 'w' ? 'Aufwärmsatz' : 'Satz ' + n,
        onclick: () => { s.type = s.type === 'w' ? '' : 'w'; keep(); draw(); } }, s.type === 'w' ? 'A' : String(n)),
      el('span', { class: 'tr-prev' }, prev),
      keys.map(k => field(s, k, { onchange: () => filled(k), inputmode: 'decimal', placeholder: '–', 'aria-label': labels[k] + ', Satz ' + (i + 1) })),
      el('button', { type: 'button', class: 'tr-ok', 'aria-pressed': String(!!s.done), 'aria-label': 'Satz geschafft', onclick: () => {
        s.done = !s.done;
        if (s.done) startRest(); else D.restEnd = null;
        keep(); draw();
      } }, icon('check', 18)),
      el('button', { type: 'button', class: 'tr-x', 'aria-label': 'Satz entfernen', onclick: () => { x.sets.splice(i, 1); keep(); draw(); } }, icon('x', 15)));
    return row;
  }
  function exerciseCard(x, i) {
    return el('section', { class: 'card tr-ex' },
      el('div', { class: 'card-head' }, thumb(x.name, x.pic), el('h2', {}, x.name),
        el('button', { type: 'button', class: 'tr-x', 'aria-label': x.name + ' entfernen', onclick: () => {
          if (x.sets.some(s => s.done) && !confirm(x.name + ' entfernen?')) return;
          D.ex.splice(i, 1); keep(); draw();
        } }, icon('x', 16))),
      el('div', { class: 'tr-set tr-labels', 'aria-hidden': 'true' }, el('span', {}, 'Satz'), el('span', {}, 'Letztes Mal'), (x.timed ? ['km', 'Min.'] : ['kg', 'Wdh.']).map(t => el('span', {}, t)), el('span', {}), el('span', {})),
      x.sets.map((s, j) => setRow(x, s, j)),
      el('div', { class: 'tr-btns tr-under' }, el('button', { type: 'button', class: 'btn sec small tr-add', onclick: () => {
        const p = x.sets[x.sets.length - 1];
        x.sets.push(Object.assign(plan([], 0), p ? { kg: p.kg, reps: p.reps, km: p.km, min: p.min } : {})); keep(); draw();
      } }, '+ Satz'),
        el('button', { type: 'button', class: 'ghost small', onclick: () => { x.timed = !x.timed; keep(); draw(); } }, x.timed ? 'Gewicht statt Zeit' : 'Zeit statt Gewicht')),
      field(x, 'note', { placeholder: 'Notiz zur Übung', 'aria-label': 'Notiz zu ' + x.name }));
  }
  function editor() {
    const save = el('button', { type: 'button', class: 'btn', onclick: () => finish(save) }, D.isNew ? 'Training beenden' : 'Speichern');
    const rest = el('select', { 'aria-label': 'Pause nach jedem Satz', onchange: e => { try { localStorage.setItem(RKEY, e.target.value); } catch (x) { /* egal */ } if (e.target.value === '0') { D.restEnd = null; keep(); paint(); } e.target.blur(); } },
      [0, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 210, 240, 300].map(n => el('option', { value: n }, n ? clock(n) + ' Min.' : 'Keine Pausenuhr')));
    rest.value = String(restLen());
    setTimeout(paint, 0);
    return el('div', { class: 'tr' },
      D.isNew ? el('section', { class: 'card tr-bar' },
        el('div', { class: 'tr-clock' }, el('b', { class: 'tr-time', role: 'timer' }), el('span', {}, 'Trainingszeit')),
        el('button', { type: 'button', class: 'btn sec tr-go', onclick: () => { startRest(true); keep(); paint(); } }, icon('clock', 16), ' Pause starten'),
        el('div', { class: 'tr-rest' },
          el('button', { type: 'button', class: 'ghost small', 'aria-label': '15 Sekunden weniger Pause', onclick: () => moveRest(-15) }, '−15'),
          el('div', { class: 'tr-clock' }, el('b', { class: 'tr-pause' }), el('span', {}, 'Pause')),
          el('button', { type: 'button', class: 'ghost small', 'aria-label': '15 Sekunden mehr Pause', onclick: () => moveRest(15) }, '+15'),
          el('button', { type: 'button', class: 'tr-x', 'aria-label': 'Pause beenden', onclick: () => { D.restEnd = null; keep(); paint(); } }, icon('x', 16)))) : null,
      D.ex.map(exerciseCard),
      el('button', { type: 'button', class: 'btn sec tr-wide', onclick: () => pick((n, p) => { const x = draftExercise(n); if (p) x.pic = p; D.ex.push(x); keep(); draw(); }) }, '+ Übung'),
      el('section', { class: 'card' },
        el('label', { class: 'field' }, el('span', {}, 'Name'), field(D, 'name')),
        el('div', { class: 'tr-two' },
          el('label', { class: 'field' }, el('span', {}, 'Beginn'), el('input', { type: 'datetime-local', value: localInput(new Date(D.start)), onchange: e => { const d = new Date(e.target.value); if (!isNaN(d)) { D.start = d.toISOString(); keep(); } } })),
          D.isNew ? el('label', { class: 'field' }, el('span', {}, 'Pause startet nach jedem Satz'), rest)
            : el('label', { class: 'field' }, el('span', {}, 'Dauer in Minuten'), field(D, 'duration', { inputmode: 'numeric' })))),
      el('section', { class: 'card' },
        el('label', { class: 'field' }, el('span', {}, 'Notiz zum Training'), el('textarea', { rows: 2, value: D.notes, oninput: e => { D.notes = e.target.value; keep(); } })),
        el('div', { class: 'tr-btns' }, save, el('button', { type: 'button', class: 'ghost', onclick: discard }, 'Verwerfen'))));
  }

  /* ---------- Trainingszeit und Pausenuhr ---------- */
  // Beides wird aus der Uhrzeit berechnet und stimmt deshalb auch nach gesperrtem Handy
  function clock(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return (h ? h + ':' + pad(m) : m) + ':' + pad(s);
  }
  function restLen() {
    let v = null;
    try { v = localStorage.getItem(RKEY); } catch (e) { /* egal */ }
    return v == null ? 180 : Number(v) || 0;
  }
  function startRest(byHand) {
    if (!D.isNew || (!restLen() && !byHand)) return;
    D.restEnd = Date.now() + (restLen() || 180) * 1000;
    // Browser erlauben Ton nur nach einem Antippen, deshalb hier vorbereiten
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC && !W.audio) W.audio = new AC();
      if (W.audio && W.audio.state === 'suspended') W.audio.resume();
    } catch (e) { /* kein Ton */ }
  }
  function moveRest(sec) { if (D && D.restEnd) { D.restEnd += sec * 1000; keep(); tick(); } }
  function paint() {
    if (!D || !D.isNew || !W.node || !document.contains(W.node)) return;
    const bar = W.node.querySelector('.tr-bar');
    if (!bar) return;
    bar.querySelector('.tr-time').textContent = clock((Date.now() - new Date(D.start)) / 1000);
    bar.querySelector('.tr-rest').hidden = !D.restEnd;
    bar.querySelector('.tr-go').hidden = !!D.restEnd;
    if (D.restEnd) bar.querySelector('.tr-pause').textContent = clock((D.restEnd - Date.now()) / 1000);
  }
  function tick() {
    if (!D || !app() || !app().S.user) return;
    if (D.restEnd && D.restEnd <= Date.now()) {
      const late = Date.now() - D.restEnd > 60000;
      D.restEnd = null; keep();
      if (!late) {
        app().toast('Pause vorbei, nächster Satz!', '', 5000);
        try {
          if (W.audio) [0, .25].forEach(t => {
            const o = W.audio.createOscillator(), g = W.audio.createGain(), at = W.audio.currentTime + t;
            o.frequency.value = 880; g.gain.setValueAtTime(.25, at); g.gain.exponentialRampToValueAtTime(.0001, at + .2);
            o.connect(g); g.connect(W.audio.destination); o.start(at); o.stop(at + .22);
          });
        } catch (e) { /* kein Ton */ }
        try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) { /* egal */ }
      }
    }
    paint();
  }
  setInterval(tick, 500);

  /* ---------- Übung auswählen ---------- */
  // Deutsche Suchwörter für die englischen Übungsnamen
  const WORDS = { bankdrücken: 'bench press', brustpresse: 'chest press', schrägbank: 'incline', negativ: 'decline', fliegende: 'fly|flye', butterfly: 'butterfly|fly', latzug: 'pulldown', klimmzug: 'pull-up|pullup|pull up|chin-up|chin up', klimmzüge: 'pull-up|pullup|pull up|chin-up|chin up',
    rudern: 'row', kniebeuge: 'squat', kniebeugen: 'squat', kreuzheben: 'deadlift', ausfallschritt: 'lunge', ausfallschritte: 'lunge', beinpresse: 'leg press', beinstrecker: 'leg extension', beinbeuger: 'leg curl', wadenheben: 'calf raise|calf press', waden: 'calf',
    schulterdrücken: 'shoulder press|overhead press|military press', seitheben: 'lateral raise|side lateral', frontheben: 'front raise', nackendrücken: 'behind neck|behind the neck', schulterheben: 'shrug', trizepsdrücken: 'pushdown|triceps extension', hammercurls: 'hammer curl', liegestütz: 'push-up|pushup|push up', liegestütze: 'push-up|pushup|push up',
    rückenstrecker: 'back extension|hyperextension', beinheben: 'leg raise', bauchpresse: 'crunch', hüftheben: 'hip thrust|glute bridge|hip lift', überzüge: 'pullover', dips: 'dip', unterarmstütz: 'plank', laufband: 'treadmill', fahrrad: 'bicycl', crosstrainer: 'elliptical', seilspringen: 'rope jumping', eng: 'close-grip|close grip|narrow', weit: 'wide', einarmig: 'one arm|one-arm|single-arm|single arm', sitzend: 'seated', stehend: 'standing', liegend: 'lying', seil: 'rope' };
  function matches(text, q) {
    text = text.toLowerCase();
    return key(q).split(/\s+/).every(w => !w || text.includes(w) || (WORDS[w] && WORDS[w].split('|').some(x => text.includes(x))));
  }
  async function pick(done) {
    let group = '';
    const own = exercises().sort((a, b) => b.list.length - a.list.length), mine = new Set(own.map(e => key(e.name)));
    const search = el('input', { type: 'search', placeholder: 'Suchen, z. B. Bankdrücken', 'aria-label': 'Übung suchen', oninput: () => fill() });
    const groups = el('select', { 'aria-label': 'Muskelgruppe', onchange: e => { group = e.target.value; fill(); } }, el('option', { value: '' }, 'Alle Muskelgruppen'));
    const list = el('div', { class: 'tr-list' });
    const take = n => { close(); done(n); };
    const item = (n, sub) => el('div', { class: 'tr-row' }, thumb(n) || el('span', { class: 'tr-th' }), el('button', { type: 'button', class: 'tr-item', onclick: () => take(n) }, el('b', {}, n), el('span', {}, sub)));
    const fill = () => {
      const q = search.value.trim(), out = [];
      const o = own.filter(e => (!group || (pic(e.name) || [])[3] === group) && matches([e.name, ...(pic(e.name) || []).slice(1, 5)].join(' '), q));
      const l = (W.lib || []).filter(x => (!group || x[3] === group) && ![x[1], x[2], ...(x[6] || [])].some(n => mine.has(key(n))) && matches(x.slice(1, 5).join(' '), q));
      if (o.length) out.push(el('div', { class: 'group-title' }, 'Deine Übungen'), ...o.map(e => item(e.name, e.list.length + '-mal gemacht' + (e.best ? ', bester Satz ' + setText(e.best) : ''))));
      if (l.length) out.push(el('div', { class: 'group-title' }, 'Übungsliste'), ...l.slice(0, 80).map(x => item(x[1], x[3] + ' · ' + x[4])));
      if (l.length > 80) out.push(el('p', { class: 'hint' }, 'Noch ' + (l.length - 80) + ' weitere, tippe ein Suchwort ein.'));
      if (q && !mine.has(key(q))) out.push(el('button', { type: 'button', class: 'btn sec tr-wide', onclick: () => { close(); choosePic(q, p => done(q, p)); } }, '„' + q + '“ als eigene Übung anlegen'));
      if (!out.length) out.push(el('p', { class: 'hint' }, 'Keine Übung gefunden.'));
      list.replaceChildren(...out); list.scrollTop = 0;
    };
    const bg = el('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) close(); } },
      el('div', { class: 'modal tr-pick', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Übung auswählen' },
        el('div', { class: 'card-head' }, el('h2', {}, 'Übung auswählen'), el('button', { type: 'button', class: 'tr-x', 'aria-label': 'Schließen', onclick: () => close() }, icon('x', 18))),
        search, groups, list));
    const onKey = e => { if (e.key === 'Escape') close(); };
    function close() { document.removeEventListener('keydown', onKey); bg.remove(); }
    document.addEventListener('keydown', onKey);
    document.body.append(bg);
    fill();
    if (!('ontouchstart' in window)) search.focus();
    if (!W.lib) {
      await loadLib();
      if (!W.lib) app().toast('Die Übungsliste lädt gerade nicht. Deine eigenen Übungen gehen trotzdem.');
    }
    groups.append(...[...new Set((W.lib || []).map(x => x[3]))].sort((a, b) => a.localeCompare(b)).map(g => el('option', { value: g }, g)));
    fill();
  }

  // Bild für eine eigene Übung: passende Vorschläge nach den Wörtern im Namen, beste zuerst
  async function choosePic(name, done) {
    await loadLib();
    const search = el('input', { type: 'search', value: name, placeholder: 'Bild suchen, z. B. Rudern', 'aria-label': 'Bild suchen', oninput: () => fill() });
    const grid = el('div', { class: 'tr-list tr-grid2' });
    const score = (x, q) => { const t = x.slice(1, 5).join(' '); return q.split(/[^\p{L}\d-]+/u).filter(w => w.length > 2).reduce((n, w) => n + (matches(t, w) ? 1 : 0), 0); };
    const fill = () => {
      const q = search.value.trim().toLowerCase();
      const list = (W.lib || []).map(x => [q ? score(x, q) : 1, x]).filter(x => x[0]).sort((a, b) => b[0] - a[0]).slice(0, 60);
      grid.replaceChildren(...(list.length ? list.map(([, x]) => el('button', { type: 'button', class: 'tr-pc', onclick: () => { close(); done(x[0]); } }, img(x, 1, true), el('span', {}, x[1]))) : [el('p', { class: 'hint' }, 'Kein passendes Bild gefunden. Versuch ein anderes Wort, zum Beispiel „Rudern“ oder „Trizeps“.')]));
      grid.scrollTop = 0;
    };
    const bg = el('div', { class: 'modal-bg' }, el('div', { class: 'modal tr-pick', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Bild auswählen' },
      el('div', { class: 'card-head' }, el('h2', {}, 'Bild für „' + name + '“')), search, grid,
      el('div', { class: 'tr-btns' }, el('button', { type: 'button', class: 'ghost', onclick: () => { close(); done(null); } }, 'Ohne Bild weiter'))));
    function close() { bg.remove(); }
    document.body.append(bg);
    fill();
  }
  // Das Bild steht bei der Übung in jeder Vorlage und im jüngsten Training, so kennt es jedes Gerät
  async function savePic(e, id) {
    if (!id) return;
    const has = r => r.exercises.some(x => key(x.name) === key(e.name));
    const jobs = W.tpl.filter(has).map(r => ['workout_templates', r]).concat([['workouts', e.list[0].w]]);
    for (const [table, r] of jobs) {
      const next = r.exercises.map(x => key(x.name) === key(e.name) ? Object.assign({}, x, { pic: id }) : x);
      const { error } = await app().sb.from(table).update({ exercises: next }).eq('id', r.id);
      if (error) return app().fail(error);
      r.exercises = next;
    }
    indexPics(); app().toast('Bild gespeichert ✓'); draw();
  }

  /* ---------- Vorlagen ---------- */
  function editTemplate(t) {
    go({ open: null, ex: null, tplEdit: { id: t && t.id || null, name: t ? t.name : '', ex: t ? t.exercises.map(x => ({ name: x.name, pic: x.pic || W.own.get(key(x.name)), sets: Array.isArray(x.sets) ? Math.max(1, x.sets.length) : x.sets })) : [] } });
  }
  function templateEditor(T) {
    const move = (i, d) => { const [x] = T.ex.splice(i, 1); T.ex.splice(i + d, 0, x); draw(); };
    const save = el('button', { class: 'btn', onclick: async () => {
      const row = { name: T.name.trim(), exercises: T.ex };
      if (!row.name) return app().toast('Gib der Vorlage einen Namen.');
      if (!T.ex.length) return app().toast('Füge mindestens eine Übung hinzu.');
      save.disabled = true;
      const t = app().sb.from('workout_templates');
      const { data, error } = await (T.id ? t.update(row).eq('id', T.id) : t.insert(Object.assign(row, { position: W.tpl.length }))).select('id, name, exercises, position').single();
      if (error) { save.disabled = false; return app().fail(error); }
      const i = W.tpl.findIndex(x => x.id === data.id);
      if (i < 0) W.tpl.push(data); else W.tpl[i] = data;
      indexPics();
      app().toast('Vorlage gespeichert ✓'); go({ tplEdit: null });
    } }, 'Vorlage speichern');
    const small = (label, text, fn, off) => el('button', { type: 'button', class: 'ghost small tr-sq', 'aria-label': label, disabled: off, onclick: fn }, text);
    return el('div', { class: 'tr' }, back(() => go({ tplEdit: null })),
      el('section', { class: 'card' },
        el('label', { class: 'field' }, el('span', {}, 'Name der Vorlage'), el('input', { type: 'text', value: T.name, placeholder: 'z. B. Push', oninput: e => { T.name = e.target.value; } })),
        T.ex.map((x, i) => el('div', { class: 'tr-tx' }, el('div', { class: 'tr-tn' }, thumb(x.name, x.pic), el('b', {}, x.name)),
          el('div', { class: 'tr-tb' },
            small('Ein Satz weniger', '−', () => { x.sets--; draw(); }, x.sets <= 1), el('span', {}, plural(x.sets, 'Satz', 'Sätze')), small('Ein Satz mehr', '+', () => { x.sets++; draw(); }, x.sets >= 12),
            el('span', { class: 'spacer' }), small(x.name + ' nach oben', '↑', () => move(i, -1), i === 0), small(x.name + ' nach unten', '↓', () => move(i, 1), i === T.ex.length - 1),
            el('button', { type: 'button', class: 'tr-x', 'aria-label': x.name + ' entfernen', onclick: () => { T.ex.splice(i, 1); draw(); } }, icon('x', 16))))),
        el('button', { type: 'button', class: 'btn sec tr-wide', onclick: () => pick((n, p) => { T.ex.push({ name: n, sets: 2, pic: p || W.own.get(key(n)) }); draw(); }) }, '+ Übung'),
        el('div', { class: 'tr-btns' }, save, T.id ? el('button', { class: 'btn danger', onclick: async () => {
          if (!confirm('Vorlage „' + T.name + '“ löschen? Deine gespeicherten Trainings bleiben.')) return;
          const { error } = await app().sb.from('workout_templates').delete().eq('id', T.id);
          if (error) return app().fail(error);
          W.tpl = W.tpl.filter(x => x.id !== T.id); go({ tplEdit: null });
        } }, 'Löschen') : null)));
  }
  function templateCard(t) {
    // Gleicher Name oder mindestens die Hälfte der Übungen, denn in Strong hießen die Pläne anders
    const mine = new Set(t.exercises.map(x => key(x.name)));
    const last = W.rows.find(w => key(w.name) === key(t.name) || w.exercises.filter(x => mine.has(key(x.name))).length * 2 >= mine.size);
    return el('div', { class: 'card tr-tpl' },
      el('div', { class: 'card-head' }, el('h2', {}, t.name), el('button', { class: 'tr-x', 'aria-label': 'Vorlage ' + t.name + ' bearbeiten', onclick: () => editTemplate(t) }, icon('edit', 17))),
      el('p', { class: 'tr-names' }, t.exercises.map(x => x.sets + '\u00a0×\u00a0' + x.name).join(', ')),
      last ? el('p', { class: 'hint tr-sub' }, 'Zuletzt ' + day(last.started_at)) : null,
      el('button', { class: 'btn', onclick: () => start(t) }, 'Starten'));
  }

  /* ---------- Verlauf, Übungen, Einzelansicht ---------- */
  const back = fn => el('button', { class: 'ghost small tr-back', onclick: fn }, icon('left', 15), ' Zurück');
  function detail(w) {
    const s = sums(w);
    return el('div', { class: 'tr' }, back(() => go({ open: null })),
      el('section', { class: 'card' },
        el('div', { class: 'card-head' }, el('h2', {}, w.name)),
        el('p', { class: 'hint tr-sub' }, day(w.started_at, true) + (w.duration_min ? ' · ' + de(w.duration_min) + ' Min.' : '') + ' · ' + plural(s.sets, 'Satz', 'Sätze') + (s.kg ? ' · ' + de(s.kg, 0) + ' kg bewegt' : '')),
        w.notes ? el('p', { class: 'tr-note' }, w.notes) : null,
        w.exercises.map(x => el('div', { class: 'tr-done' }, el('b', {}, x.name),
          x.sets.map((y, i) => el('div', { class: 'tr-line' }, el('span', {}, y.type === 'w' ? 'A' : String(x.sets.slice(0, i + 1).filter(work).length)), setText(y), y.type === 'd' ? ' (Dropsatz)' : y.type === 'f' ? ' (bis zum Versagen)' : '')),
          x.note ? el('p', { class: 'tr-note' }, x.note) : null)),
        el('div', { class: 'tr-btns' },
          el('button', { class: 'btn', onclick: () => start(w) }, 'Noch einmal trainieren'),
          el('button', { class: 'ghost', onclick: () => edit(w) }, 'Bearbeiten'),
          el('button', { class: 'ghost', onclick: () => editTemplate({ name: w.name, exercises: w.exercises }) }, 'Als Vorlage speichern'),
          el('button', { class: 'btn danger', onclick: async () => {
            if (!confirm('Training „' + w.name + '“ vom ' + day(w.started_at) + ' löschen?')) return;
            const { error } = await app().sb.from('workouts').delete().eq('id', w.id);
            if (error) return app().fail(error);
            W.rows = W.rows.filter(r => r.id !== w.id);
            if (window.OrganizerGesundheit) window.OrganizerGesundheit.changed();
            go({ open: null });
          } }, 'Löschen'))));
  }
  function exerciseDetail(e) {
    return el('div', { class: 'tr' }, back(() => go({ ex: null })),
      el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', {}, e.name)),
        pic(e.name) ? motion(pic(e.name)) : null,
        el('div', { class: 'tr-btns tr-pb' }, el('button', { class: 'ghost small', onclick: () => choosePic(e.name, p => savePic(e, p)) }, pic(e.name) ? 'Anderes Bild wählen' : 'Bild auswählen')),
        el('div', { class: 'big-stats tr-2' },
          el('div', {}, el('b', {}, e.best ? setText(e.best) : '–'), el('span', {}, 'bester Satz')),
          el('div', {}, el('b', {}, de(e.list.length)), el('span', {}, 'mal trainiert'))),
        progress(e),
        e.list.slice(0, 100).map(({ w, x }) => el('div', { class: 'row' }, el('div', { class: 'grow', onclick: () => go({ open: w.id }) },
          el('div', { class: 'title' }, x.sets.filter(work).map(setText).join(' · ') || 'nur aufgewärmt'), el('div', { class: 'meta' }, day(w.started_at)))))));
  }
  // Bestes Gewicht pro Training als Linie, die genauen Werte stehen in der Liste darunter
  function progress(e) {
    const pts = e.list.map(({ w, x }) => { const b = bestOf(x.sets); return b && b.kg ? { t: +new Date(w.started_at), v: b.kg, b } : null; }).filter(Boolean).reverse();
    if (pts.length < 3) return null;
    const NS = 'http://www.w3.org/2000/svg', X = 600, Y = 180, L = 44, R = 12, T = 12, B = 26;
    const lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v)), raw = (hi - lo || Math.abs(hi) || 1) / 3;
    const mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map(n => n * mag).find(n => n >= raw);
    const a = Math.floor(lo / step) * step, z = Math.max(a + step, Math.ceil(hi / step) * step);
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const px = t => L + (t - t0) / (t1 - t0 || 1) * (X - L - R), py = v => T + (z - v) / (z - a) * (Y - T - B);
    const n = (tag, at, text) => { const k = document.createElementNS(NS, tag); Object.entries(at).forEach(([q, v]) => k.setAttribute(q, v)); if (text != null) k.textContent = text; return k; };
    const svg = n('svg', { viewBox: '0 0 ' + X + ' ' + Y, role: 'img', 'aria-label': 'Bestes Gewicht pro Training, von ' + de(pts[0].v) + ' auf ' + de(pts[pts.length - 1].v) + ' kg' });
    for (let v = a; v <= z + step / 2; v += step) svg.append(n('line', { class: 'tr-grid', x1: L, x2: X - R, y1: py(v), y2: py(v) }), n('text', { x: L - 8, y: py(v) + 4, 'text-anchor': 'end' }, de(v)));
    const my = t => new Date(t).toLocaleDateString('de-DE', { month: 'short', year: 'numeric' });
    svg.append(n('text', { x: L, y: Y - 5 }, my(t0)), n('text', { x: X - R, y: Y - 5, 'text-anchor': 'end' }, my(t1)),
      n('path', { class: 'tr-lin', d: pts.map((p, i) => (i ? 'L' : 'M') + px(p.t).toFixed(1) + ' ' + py(p.v).toFixed(1)).join('') }));
    const cross = n('line', { class: 'tr-cross', y1: T, y2: Y - B }), dot = n('circle', { class: 'tr-dot', r: 5 });
    svg.append(cross, dot);
    const tip = el('div', { class: 'tr-tip' });
    const show = p => {
      const x = px(p.t); cross.setAttribute('x1', x); cross.setAttribute('x2', x); dot.setAttribute('cx', x); dot.setAttribute('cy', py(p.v));
      tip.replaceChildren(el('b', {}, setText(p.b)), ' ' + day(p.t));
    };
    svg.addEventListener('pointermove', ev => {
      const r = svg.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * X;
      cross.style.opacity = 1; show(pts.reduce((m, p) => Math.abs(px(p.t) - x) < Math.abs(px(m.t) - x) ? p : m));
    });
    const reset = () => { cross.style.opacity = 0; show(pts[pts.length - 1]); };
    svg.addEventListener('pointerleave', reset); reset();
    return el('div', { class: 'tr-chart' }, el('div', { class: 'group-title' }, 'Bestes Gewicht pro Training in kg'), svg, tip);
  }
  function historyList() {
    const out = [];
    let month = '';
    W.rows.slice(0, W.limit).forEach(w => {
      const m = new Date(w.started_at).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
      if (m !== month) { month = m; out.push(el('div', { class: 'group-title' }, m)); }
      const s = sums(w);
      out.push(el('div', { class: 'row' }, el('div', { class: 'grow', role: 'button', tabindex: 0, onclick: () => go({ open: w.id }), onkeydown: e => { if (e.key === 'Enter') go({ open: w.id }); } },
        el('div', { class: 'title' }, w.name),
        el('div', { class: 'meta' }, el('span', {}, day(w.started_at)), w.duration_min ? el('span', {}, icon('clock', 13), de(w.duration_min) + ' Min.') : null,
          el('span', {}, plural(w.exercises.length, 'Übung', 'Übungen')), el('span', {}, plural(s.sets, 'Satz', 'Sätze'))))));
    });
    if (W.rows.length > W.limit) out.push(el('button', { class: 'ghost tr-more', onclick: () => { W.limit += 100; draw(); } }, 'Ältere anzeigen'));
    return out;
  }
  // Steigerung: stärkster Satz der letzten drei Trainings gegen den der drei davor.
  // Gewicht und Wiederholungen zusammen über das geschätzte Maximalgewicht (Epley: kg × (1 + Wdh. / 30)).
  const power = s => s.kg > 0 ? s.kg * (1 + (s.reps || 1) / 30) : s.kg < 0 ? s.kg + (s.reps || 0) * .8 : s.reps || s.km || s.sec || 0;
  const top = list => list.flatMap(({ x }) => x.sets.filter(work)).reduce((b, s) => !b || power(s) > power(b) ? s : b, null);
  function trends() {
    const since = Date.now() - 90 * 864e5;
    const list = exercises().filter(e => new Date(e.list[0].w.started_at) >= since).map(e => {
      const n = Math.min(3, Math.floor(e.list.length / 2)), now = n && top(e.list.slice(0, n)), old = n && top(e.list.slice(n, 2 * n));
      if (!now || !old) return null;
      const d = power(now) - power(old), tol = Math.abs(power(old)) * .01;
      return { e, now, old, dir: d > tol ? 'up' : d < -tol ? 'down' : 'same' };
    }).filter(Boolean).sort((a, b) => b.e.list.length - a.e.list.length);
    const T = { up: ['▲', 'gesteigert'], same: ['=', 'gleich'], down: ['▼', 'weniger'] }, count = k => list.filter(x => x.dir === k).length;
    if (!list.length) return el('p', { class: 'hint' }, 'Für einen Vergleich brauche ich jede Übung mindestens zweimal in den letzten drei Monaten.');
    return [el('div', { class: 'big-stats' }, Object.keys(T).map(k => el('div', {}, el('b', {}, count(k)), el('span', {}, T[k][1])))),
      el('p', { class: 'hint' }, 'Dein stärkster Satz aus den letzten Trainings (bis zu drei) im Vergleich zu denen davor. Übungen der letzten drei Monate.'),
      list.map(({ e, now, old, dir }) => el('div', { class: 'row' }, el('span', { class: 'tr-dir ' + dir, role: 'img', 'aria-label': T[dir][1] }, T[dir][0]),
        el('div', { class: 'grow', role: 'button', tabindex: 0, onclick: () => go({ ex: key(e.name) }), onkeydown: k => { if (k.key === 'Enter') go({ ex: key(e.name) }); } },
          el('div', { class: 'title' }, e.name), el('div', { class: 'meta' }, el('span', {}, setText(now)), el('span', {}, 'davor ' + setText(old))))))];
  }
  function exerciseList() {
    const box = el('div');
    const fill = () => {
      const list = exercises().filter(e => key(e.name).includes(key(W.q))).sort((a, b) => b.list.length - a.list.length);
      box.replaceChildren(...(list.length ? list.map(e => el('div', { class: 'row' }, thumb(e.name), el('div', { class: 'grow', role: 'button', tabindex: 0, onclick: () => go({ ex: key(e.name) }), onkeydown: k => { if (k.key === 'Enter') go({ ex: key(e.name) }); } },
        el('div', { class: 'title' }, e.name),
        el('div', { class: 'meta' }, el('span', {}, 'Bester Satz: ' + (e.best ? setText(e.best) : '–')), el('span', {}, de(e.list.length) + '-mal'), el('span', {}, 'zuletzt ' + day(e.list[0].w.started_at)))))) : [el('p', { class: 'hint' }, 'Keine Übung gefunden.')]));
    };
    fill();
    return [el('input', { type: 'search', value: W.q, placeholder: 'Übung suchen', 'aria-label': 'Übung suchen', oninput: e => { W.q = e.target.value; fill(); } }), box];
  }
  function overview() {
    const now = new Date(), week = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7);
    const since = d => W.rows.filter(w => new Date(w.started_at) >= d).length;
    const file = el('input', { type: 'file', style: 'display:none', onchange: e => { const f = e.target.files[0]; e.target.value = ''; if (f) importFile(f); } });
    const strong = el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', {}, 'Aus Strong übernehmen')),
      el('p', { class: 'hint' }, (W.rows.length ? '' : 'Danach stehen beim Training die Werte vom letzten Mal schon in den Feldern. ') +
        'In Strong: Einstellungen öffnen, „Export Data“ antippen (am iPhone „Export Strong Data“) und die Datei hier auswählen. Mehrmals geht auch, Doppeltes wird erkannt.'),
      file, el('button', { class: 'btn sec', disabled: !W.loaded, onclick: () => file.click() }, 'Strong-Datei auswählen'));
    const first = W.loaded && !W.rows.length; // solange noch nichts da ist, steht das Übernehmen ganz oben
    return el('div', { class: 'tr' },
      first ? strong : null,
      W.error ? el('p', { class: 'hint' }, 'Deine Trainings konnten nicht geladen werden. ', el('button', { class: 'ghost small', onclick: load }, 'Neu laden')) : null,
      el('div', { class: 'group-title' }, 'Welches Training machst du?'),
      el('div', { class: 'tr-tpls' }, W.tpl.map(templateCard)),
      el('div', { class: 'tr-btns tr-start' },
        el('button', { class: 'btn sec', disabled: !W.loaded, onclick: () => editTemplate(null) }, '+ Neue Vorlage'),
        el('button', { class: 'ghost', disabled: !W.loaded, onclick: () => start() }, 'Leeres Training starten')),
      el('section', { class: 'card' },
        el('div', { class: 'big-stats' },
          el('div', {}, el('b', {}, de(since(week))), el('span', {}, 'diese Woche')),
          el('div', {}, el('b', {}, de(since(new Date(now.getFullYear(), now.getMonth(), 1)))), el('span', {}, 'diesen Monat')),
          el('div', {}, el('b', {}, de(W.rows.length)), el('span', {}, 'insgesamt')))),
      W.rows.length ? el('section', { class: 'card' },
        el('div', { class: 'seg', role: 'group', 'aria-label': 'Ansicht' }, [['verlauf', 'Verlauf'], ['fortschritt', 'Fortschritt'], ['uebungen', 'Übungen']].map(([id, l]) =>
          el('button', { class: W.tab === id ? 'on' : '', 'aria-pressed': String(W.tab === id), onclick: () => { W.tab = id; draw(); } }, l))),
        W.tab === 'verlauf' ? historyList() : W.tab === 'fortschritt' ? trends() : exerciseList()) : !W.error ? el('p', { class: 'hint' }, W.loaded ? 'Noch keine Trainings.' : 'Lade Trainings …') : null,
      first ? null : strong,
      el('p', { class: 'hint tr-src' }, 'Übungsbilder: ', el('a', { href: 'https://repdb.co', target: '_blank', rel: 'noopener' }, 'Exercise data by RepDB (repdb.co)'), '. Wadendrücken an der Beinpresse: ', el('a', { href: 'https://github.com/everkinetic/data', target: '_blank', rel: 'noopener' }, 'Everkinetic'), ', ', el('a', { href: 'https://creativecommons.org/licenses/by-sa/4.0/', target: '_blank', rel: 'noopener' }, 'CC BY-SA 4.0'), ', Größe angepasst.'));
  }
  function build() {
    if (D) return editor();
    if (W.tplEdit) return templateEditor(W.tplEdit);
    const w = W.open && W.rows.find(r => r.id === W.open);
    if (w) return detail(w);
    const e = W.ex && exercises().find(x => key(x.name) === W.ex);
    return e ? exerciseDetail(e) : overview();
  }

  /* ---------- Strong-Datei lesen ---------- */
  function csv(text) {
    text = text.replace(/^\uFEFF/, '');
    const head = text.split(/\r?\n/, 1)[0];
    const sep = [';', ',', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (c === '"' && cell === '') quoted = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
    return rows.filter(r => r.some(x => x.trim()));
  }
  // Uhrzeit mit der Zeitzone aus der Datei, sonst mit der des Geräts
  function when(s, zone) {
    const off = /([+-]\d\d:\d\d)/.exec(zone);
    const d = new Date(s.replace(' ', 'T') + (off ? off[1] : ''));
    return isNaN(d) ? null : d;
  }
  // „1h 5m“, „45m“, „01:02:00“ oder Sekunden
  function minutes(s) {
    s = String(s || '').trim();
    if (!s) return null;
    let sec = 0;
    if (/^\d+:\d\d(:\d\d)?$/.test(s)) { const p = s.split(':').map(Number); sec = p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 3600 + p[1] * 60; }
    else if (/^\d+(\.\d+)?$/.test(s)) sec = Number(s);
    else for (const m of s.matchAll(/(\d+)\s*([a-z])/gi)) sec += m[1] * ({ h: 3600, m: 60, s: m[2] === 'S' ? 3600 : 1 }[m[2].toLowerCase()] || 0);
    const min = Math.round(sec / 60);
    return min && min <= MAX_MIN ? min : null; // darüber wurde in Strong das Beenden vergessen
  }
  // Spalten der aktuellen Strong-Datei (Dezember 2026) und der älteren Fassungen
  const COLS = {
    date: /^date$/, zone: /^timezone$/, name: /^workout( name)?$/, duration: /^(duration|workout duration( \(s\))?)$/,
    ex: /^exercise( name)?$/, order: /^set( order)?$/, kg: /^weight( \((kgs?|lbs?)\))?$/, kgUnit: /^weight unit$/, reps: /^reps$/, rpe: /^rpe$/,
    km: /^distance( \((km|m|mi|ft|yd)\))?$/, kmUnit: /^distance unit$/, sec: /^(seconds|duration \(s\))$/, note: /^(notes|exercise notes)$/, wNote: /^workout notes$/
  };
  // Automatische Namen aus Strong sagen nichts aus. Steht das Thema in der Notiz, wird es der Name.
  const AUTO = /^(neue workout-vorlage|new workout template|(morgen|mittags|nachmittags|abend|nacht)-workout|(morning|midday|afternoon|evening|night) workout)$/i;
  function parseStrong(text) {
    const rows = csv(text);
    const head = (rows.shift() || []).map(h => h.trim().toLowerCase());
    const at = {};
    Object.keys(COLS).forEach(k => { at[k] = head.findIndex(h => COLS[k].test(h)); });
    if (at.date < 0 || at.ex < 0 || (at.reps < 0 && at.sec < 0)) throw new Error('Das sieht nicht nach einer Strong-Datei aus. Spalten in der Datei: ' + (head.join(', ') || 'keine'));
    const unitIn = i => { const m = i < 0 ? null : /\((.+)\)/.exec(head[i]); return m ? m[1] : ''; };
    const by = new Map();
    let skipped = 0, noUnit = false, sets = 0;
    rows.forEach(r => {
      const g = k => at[k] < 0 ? '' : (r[at[k]] || '').trim();
      const d = when(g('date'), g('zone')), exName = g('ex');
      if (!d || !exName) { skipped++; return; }
      const id = g('date') + '|' + g('name');
      const swap = AUTO.test(g('name')) && g('wNote');
      if (!by.has(id)) by.set(id, { name: (swap ? g('wNote') : g('name')) || 'Training', started_at: d.toISOString(), duration_min: minutes(g('duration')), notes: swap ? null : g('wNote') || null, exercises: [], import_key: 'strong:' + id });
      const w = by.get(id);
      let x = w.exercises.find(y => y.name === exName);
      if (!x) { x = { name: exName, sets: [] }; w.exercises.push(x); }
      const note = g('note');
      if (note && !(x.note || '').split('\n').includes(note)) x.note = x.note ? x.note + '\n' + note : note;
      const o = g('order').toLowerCase();
      if (/rest|note/.test(o)) return; // Pausenzeiten und reine Notizzeilen sind keine Sätze
      const s = {};
      const kg = num(g('kg')), reps = pos(g('reps')), km = pos(g('km')), sec = pos(g('sec')), rpe = num(g('rpe'));
      if (kg) {
        const u = (g('kgUnit') || unitIn(at.kg)).toLowerCase();
        if (!u) noUnit = true;
        s.kg = /^lb/.test(u) ? Math.round(kg * 45.359237) / 100 : kg;
        if (!u) s.raw = true;
      }
      if (reps) s.reps = reps;
      if (km) {
        const u = (g('kmUnit') || unitIn(at.km)).toLowerCase();
        s.km = Math.round(km * (u === 'mi' ? 1.609344 : u === 'm' ? .001 : u === 'ft' ? .0003048 : u === 'yd' ? .0009144 : 1) * 1000) / 1000;
      }
      if (sec) s.sec = Math.round(sec);
      if (rpe) s.rpe = rpe;
      if (!Object.keys(s).length) return;
      if (/^w/.test(o)) s.type = 'w'; else if (/^d/.test(o)) s.type = 'd'; else if (/^f/.test(o)) s.type = 'f';
      x.sets.push(s); sets++;
    });
    const list = [...by.values()].map(w => Object.assign(w, { exercises: w.exercises.filter(x => x.sets.length || x.note) })).filter(w => w.exercises.length);
    if (!list.length) throw new Error('In der Datei stehen keine Trainings.');
    return { list, sets, skipped, noUnit };
  }
  async function importFile(f) {
    let p;
    try { p = parseStrong(await f.text()); } catch (e) { app().toast(e.message, 'error', 8000); return; }
    const have = new Set(W.rows.map(r => r.import_key).filter(Boolean));
    const fresh = p.list.filter(w => !have.has(w.import_key));
    const dates = p.list.map(w => w.started_at).sort();
    if (!fresh.length) { app().toast('Alle ' + p.list.length + ' Trainings aus der Datei sind schon da.', '', 5000); return; }
    const unit = el('select', { 'aria-label': 'Einheit' }, el('option', { value: 'kg' }, 'Kilogramm'), el('option', { value: 'lb' }, 'Pfund (lbs)'));
    const msg = el('p', { class: 'err' });
    const ok = el('button', { class: 'btn', onclick: async () => {
      ok.disabled = true; msg.textContent = '';
      const rows = fresh.map(w => Object.assign({}, w, { exercises: w.exercises.map(x => Object.assign({}, x, { sets: x.sets.map(s => {
        const o = Object.assign({}, s); delete o.raw;
        if (s.raw && unit.value === 'lb') o.kg = Math.round(s.kg * 45.359237) / 100;
        return o;
      }) })) }));
      try {
        for (let i = 0; i < rows.length; i += 200) {
          ok.textContent = i + ' von ' + rows.length + ' …';
          const { error } = await app().sb.from('workouts').upsert(rows.slice(i, i + 200), { onConflict: 'user_id,import_key', ignoreDuplicates: true });
          if (error) throw error;
        }
      } catch (e) {
        console.error(e); ok.disabled = false; ok.textContent = 'Noch einmal versuchen';
        msg.textContent = 'Das hat nicht ganz geklappt. Versuch es noch einmal, doppelt wird nichts.'; load(); return;
      }
      bg.remove(); app().toast(plural(rows.length, 'Training', 'Trainings') + ' übernommen ✓', '', 5000); load();
    } }, plural(fresh.length, 'Training', 'Trainings') + ' übernehmen');
    const bg = el('div', { class: 'modal-bg' }, el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      el('h2', {}, 'Aus Strong übernehmen'),
      el('p', {}, plural(p.list.length, 'Training', 'Trainings') + ' mit ' + plural(p.sets, 'Satz', 'Sätzen') + ', vom ' + day(dates[0]) + ' bis ' + day(dates[dates.length - 1]) + '.'),
      fresh.length < p.list.length ? el('p', {}, plural(p.list.length - fresh.length, 'Training ist', 'Trainings sind') + ' schon da und wird nicht doppelt angelegt.'.replace('wird', p.list.length - fresh.length === 1 ? 'wird' : 'werden')) : null,
      p.skipped ? el('p', { class: 'hint' }, plural(p.skipped, 'Zeile', 'Zeilen') + ' ohne lesbares Datum oder Übung ausgelassen.') : null,
      p.noUnit ? el('label', { class: 'field' }, el('span', {}, 'Die Gewichte in der Datei sind in'), unit) : null,
      msg, el('div', { class: 'modal-actions' }, ok, el('button', { class: 'ghost', onclick: () => bg.remove() }, 'Abbrechen'))));
    document.body.append(bg);
  }

  /* ---------- Anbindung an app.js ---------- */
  function view() {
    W.node = build();
    setTimeout(loadLib, 0);
    if (!W.loading && Date.now() - W.at > RELOAD_MS) setTimeout(load, 0);
    return W.node;
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && W.node && document.contains(W.node)) load(); });
  // Eine Ebene zurück (Zurück-Taste, siehe organizerBack in app.js). Ein laufendes Training bleibt dabei gespeichert.
  function stepBack() {
    if (D || !W.node || !W.node.isConnected) return false;
    const k = ['tplEdit', 'open', 'ex'].find(x => W[x]);
    if (k) go({ [k]: null });
    return !!k;
  }
  window.OrganizerTraining = { view, parseStrong, back: stepBack };
})();
