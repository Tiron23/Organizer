'use strict';
(function () {
  const CFG = window.CONFIG || {};
  if (!CFG.SUPABASE_URL || !CFG.SUPABASE_KEY) {
    document.getElementById('app').textContent = 'config.js ist nicht ausgefüllt.';
    return;
  }
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);

  /* ---------- Zustand ---------- */
  const TABLES = ['modules', 'tasks', 'events', 'notes', 'study_items', 'files'];
  const BUCKET = 'uni-files';
  const KINDS = {
    termin: { label: 'Termin', icon: '📅' },
    vorlesung: { label: 'Vorlesung', icon: '🎓' },
    abgabe: { label: 'Abgabe', icon: '📤' },
    klausur: { label: 'Klausur', icon: '📝' }
  };
  const isImportant = e => e.kind === 'klausur' || e.kind === 'abgabe';
  const FILE_CATS = { skript: 'Skript', uebung: 'Übung', sonstiges: 'Sonstiges' };
  const COLORS = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#06b6d4', '#8b5cf6', '#ef4444', '#84cc16'];
  const S = {
    user: null, view: 'heute', channel: null,
    data: Object.fromEntries(TABLES.map(t => [t, []])),
    calMonth: null, calSel: null,
    noteSel: null, noteQ: '', noteMod: '',
    taskMod: '', showDone: false,
    studyDone: false, fileMod: '', fileCat: ''
  };

  /* ---------- Hilfsfunktionen ---------- */
  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    const add = k => {
      if (k == null || k === false) return;
      if (Array.isArray(k)) return k.forEach(add);
      n.append(k.nodeType ? k : document.createTextNode(String(k)));
    };
    kids.forEach(add);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['value', 'checked', 'disabled', 'required', 'selected'].includes(k)) n[k] = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    return n;
  }
  const $ = (s, r) => (r || document).querySelector(s);
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const todayS = () => ymd(new Date());
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
  const monthStart = s => s.slice(0, 7) + '-01';
  const fmtShort = s => parse(s).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
  const fmtLong = s => parse(s).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  const fmtTime = iso => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const timeVal = iso => { const d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  function relDay(s) {
    const t = todayS();
    if (s === t) return 'Heute';
    if (s === addDays(t, 1)) return 'Morgen';
    if (s === addDays(t, -1)) return 'Gestern';
    return fmtShort(s);
  }
  function daysUntil(s) { return Math.round((parse(s) - parse(todayS())) / 86400000); }
  function countdown(s) {
    const n = daysUntil(s);
    if (n === 0) return 'heute';
    if (n === 1) return 'morgen';
    if (n < 0) return n === -1 ? 'gestern' : `vor ${-n} Tagen`;
    if (n < 14) return `in ${n} Tagen`;
    return `in ${Math.round(n / 7)} Wochen`;
  }
  function dayCount(s) { const n = daysUntil(s); return n === 0 ? 'Heute' : n === 1 ? 'Morgen' : n + ' Tage'; }
  const weekStart = s => addDays(s, -((parse(s).getDay() + 6) % 7));
  function fmtSize(b) {
    if (b == null) return '';
    if (b < 1024) return b + ' B';
    if (b < 1048576) return Math.round(b / 1024) + ' KB';
    return (b / 1048576).toFixed(1).replace('.', ',') + ' MB';
  }
  const byDue = (a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999') ||
    ((a.priority || 2) - (b.priority || 2)) || String(a.created_at).localeCompare(String(b.created_at));

  let toastTimer;
  function toast(msg, kind, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    if (ms !== 0) toastTimer = setTimeout(() => { t.className = ''; }, ms || 2800);
  }
  function fail(err) {
    console.error(err);
    toast((err && err.message) || String(err), 'error', 4500);
  }

  /* ---------- Hell / Dunkel ---------- */
  const THEMES = [['auto', '🖥️', 'Automatisch'], ['light', '☀️', 'Hell'], ['dark', '🌙', 'Dunkel']];
  function getTheme() { try { return localStorage.getItem('theme') || 'auto'; } catch (e) { return 'auto'; } }
  function isDark() {
    const t = getTheme();
    return t === 'dark' || (t === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function applyTheme(t) {
    try { if (t === 'auto') localStorage.removeItem('theme'); else localStorage.setItem('theme', t); } catch (e) { /* egal */ }
    if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    const meta = $('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', isDark() ? '#12131a' : '#4f46e5');
    const b = $('#themeBtn');
    if (b) { const x = THEMES.find(z => z[0] === t); b.textContent = x[1]; b.title = 'Darstellung: ' + x[2]; }
  }
  function cycleTheme() {
    const i = THEMES.findIndex(z => z[0] === getTheme());
    const next = THEMES[(i + 1) % THEMES.length];
    applyTheme(next[0]);
    toast('Darstellung: ' + next[2]);
    if (S.view === 'mehr') render();
  }
  function themeSwitch() {
    const cur = getTheme();
    return el('div', { class: 'seg', role: 'group', 'aria-label': 'Darstellung' },
      THEMES.map(([id, ic, lb]) => el('button', { class: id === cur ? 'on' : '', onclick: () => { applyTheme(id); render(); } }, ic + ' ' + lb)));
  }

  /* ---------- Daten ---------- */
  const mod = id => S.data.modules.find(m => m.id === id);
  function chip(id) {
    const m = mod(id);
    return m ? el('span', { class: 'chip', style: `--c:${m.color || '#888'}` }, el('i'), m.name) : null;
  }
  function upsertLocal(table, row) {
    const arr = S.data[table];
    const i = arr.findIndex(r => r.id === row.id);
    if (i >= 0) arr[i] = row; else arr.push(row);
  }
  async function loadAll() {
    const res = await Promise.all(TABLES.map(t => sb.from(t).select('*')));
    res.forEach((r, i) => {
      if (r.error) fail(r.error); else S.data[TABLES[i]] = r.data;
    });
  }
  async function dbInsert(table, row) {
    const { data, error } = await sb.from(table).insert(row).select().single();
    if (error) { fail(error); return null; }
    upsertLocal(table, data);
    render();
    return data;
  }
  async function dbUpdate(table, id, patch) {
    const { data, error } = await sb.from(table).update(patch).eq('id', id).select().single();
    if (error) { fail(error); return null; }
    upsertLocal(table, data);
    render();
    return data;
  }
  async function dbDelete(table, id) {
    const { error } = await sb.from(table).delete().eq('id', id);
    if (error) { fail(error); return false; }
    S.data[table] = S.data[table].filter(r => r.id !== id);
    render();
    return true;
  }
  async function toggleDone(table, row, val) {
    row.done = val;
    render();
    const { error } = await sb.from(table).update({ done: val }).eq('id', row.id);
    if (error) { row.done = !val; fail(error); render(); }
  }

  /* ---------- Live-Sync ---------- */
  let renderTimer;
  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => {
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest('#view')) { scheduleRender(); return; }
      render();
    }, 250);
  }
  function onChange(table, p) {
    if (p.eventType === 'DELETE') {
      S.data[table] = S.data[table].filter(r => r.id !== p.old.id);
    } else {
      const a = document.activeElement;
      if (table === 'notes' && p.new.id === S.noteSel && a && a.closest && a.closest('.note-editor')) return;
      upsertLocal(table, p.new);
    }
    scheduleRender();
  }
  function subscribe() {
    if (S.channel) sb.removeChannel(S.channel);
    let ch = sb.channel('organizer');
    TABLES.forEach(t => { ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, p => onChange(t, p)); });
    ch.subscribe(status => {
      const d = $('#sync');
      if (d) { d.classList.toggle('on', status === 'SUBSCRIBED'); d.title = status === 'SUBSCRIBED' ? 'Live synchronisiert' : 'Nicht live verbunden'; }
    });
    S.channel = ch;
  }

  /* ---------- Modal ---------- */
  function openModal(opts) {
    const inputs = {};
    const form = el('form', { novalidate: true });
    const errLine = el('p', { class: 'err' });
    const body = [];
    opts.fields.forEach(f => {
      let inp;
      if (f.type === 'textarea') inp = el('textarea', { rows: 4 });
      else if (f.type === 'select') inp = el('select', {}, f.options.map(([v, l]) => el('option', { value: v }, l)));
      else inp = el('input', { type: f.type || 'text' });
      if (f.type === 'checkbox') inp.checked = !!f.value; else inp.value = f.value == null ? '' : f.value;
      if (f.placeholder) inp.placeholder = f.placeholder;
      if (f.step) inp.setAttribute('step', f.step);
      if (f.min != null) inp.setAttribute('min', f.min);
      inputs[f.key] = inp;
      const node = f.type === 'checkbox'
        ? el('label', { class: 'check' }, inp, f.label)
        : el('label', { class: 'field' }, el('span', {}, f.label), inp);
      body.push({ f, node });
    });
    // Felder mit "pair" stehen nebeneinander
    const nodes = [];
    for (let i = 0; i < body.length; i++) {
      if (body[i].f.pair && body[i + 1]) { nodes.push(el('div', { class: 'two' }, body[i].node, body[i + 1].node)); i++; }
      else nodes.push(body[i].node);
    }
    const saveBtn = el('button', { class: 'btn', type: 'submit' }, opts.saveLabel || 'Speichern');
    const actions = el('div', { class: 'modal-actions' },
      saveBtn,
      el('button', { class: 'ghost', type: 'button', onclick: close }, 'Abbrechen'),
      el('span', { class: 'spacer' }),
      opts.onDelete ? el('button', { class: 'btn danger', type: 'button', onclick: async () => {
        if (!confirm(opts.deleteConfirm || 'Wirklich löschen?')) return;
        await opts.onDelete(); close();
      } }, 'Löschen') : null);
    form.append(...nodes, errLine, actions);
    const bg = el('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) close(); } },
      el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, el('h2', {}, opts.title), form));
    const onKey = e => { if (e.key === 'Escape') close(); };
    function close() { document.removeEventListener('keydown', onKey); bg.remove(); }
    const values = () => {
      const v = {};
      for (const f of opts.fields) {
        const i = inputs[f.key];
        if (f.type === 'checkbox') v[f.key] = i.checked;
        else if (f.type === 'number') v[f.key] = i.value === '' ? null : Number(i.value);
        else v[f.key] = i.value.trim();
      }
      return v;
    };
    const react = () => opts.onInput && opts.onInput(inputs, values());
    form.addEventListener('input', react);
    form.addEventListener('change', react);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      errLine.textContent = '';
      const v = values();
      for (const f of opts.fields) if (f.required && !v[f.key]) { errLine.textContent = `${f.label} fehlt.`; inputs[f.key].focus(); return; }
      saveBtn.disabled = true;
      let res;
      try { res = await opts.onSave(v); } catch (x) { res = x.message || String(x); }
      if (typeof res === 'string') { errLine.textContent = res; saveBtn.disabled = false; return; }
      close();
    });
    document.addEventListener('keydown', onKey);
    document.body.append(bg);
    react();
    const first = opts.fields.find(f => f.required) || opts.fields[0];
    if (first && !/^(date|time|checkbox|select)$/.test(first.type || '') && !('ontouchstart' in window)) inputs[first.key].focus();
  }

  function moduleOptions(none) {
    return [['', none || 'Kein Modul'], ...S.data.modules.slice().sort((a, b) => a.name.localeCompare(b.name)).map(m => [m.id, m.name])];
  }
  function moduleSelect(value, none, onchange) {
    const s = el('select', { onchange }, moduleOptions(none).map(([v, l]) => el('option', { value: v }, l)));
    s.value = value || '';
    return s;
  }

  /* ---------- Gemeinsame Bausteine ---------- */
  function card(title, content, extra) {
    return el('section', { class: 'card' },
      title ? el('div', { class: 'card-head' }, el('h2', {}, title), extra) : null, content);
  }
  const hint = t => el('p', { class: 'hint' }, t);

  function taskRow(t) {
    const overdue = t.due_date && !t.done && t.due_date < todayS();
    return el('div', { class: 'row' + (t.done ? ' done' : '') },
      el('input', { type: 'checkbox', checked: t.done, 'aria-label': 'Erledigt', onchange: e => toggleDone('tasks', t, e.target.checked) }),
      el('div', { class: 'grow', onclick: () => editTask(t) },
        el('div', { class: 'title' }, t.priority === 1 ? '❗ ' : '', t.title),
        el('div', { class: 'meta' },
          t.due_date ? el('span', { class: overdue ? 'overdue' : '' }, '📅 ' + relDay(t.due_date)) : null,
          chip(t.module_id),
          t.notes ? el('span', {}, '📝') : null)));
  }
  function studyRow(s) {
    return el('div', { class: 'row' + (s.done ? ' done' : '') },
      el('input', { type: 'checkbox', checked: s.done, 'aria-label': 'Erledigt', onchange: e => toggleDone('study_items', s, e.target.checked) }),
      el('div', { class: 'grow', onclick: () => editStudy(s) },
        el('div', { class: 'title' }, s.title),
        el('div', { class: 'meta' },
          s.duration_min ? el('span', {}, '⏱ ' + s.duration_min + ' Min.') : null,
          chip(s.module_id))));
  }
  const evStart = e => ymd(new Date(e.start_at));
  const evEnd = e => (e.end_at ? ymd(new Date(e.end_at)) : evStart(e));
  const eventsOn = d => S.data.events.filter(e => evStart(e) <= d && d <= evEnd(e))
    .sort((a, b) => (b.all_day - a.all_day) || (new Date(a.start_at) - new Date(b.start_at)));
  function eventRow(e) {
    const multi = evEnd(e) !== evStart(e);
    const when = e.all_day ? 'ganztägig' : fmtTime(e.start_at) + (e.end_at && !multi ? '–' + fmtTime(e.end_at) : '');
    const k = KINDS[e.kind] && e.kind !== 'termin' ? KINDS[e.kind] : null;
    return el('div', { class: 'row' + (isImportant(e) ? ' imp k-' + e.kind : '') },
      el('div', { class: 'time' }, when),
      el('div', { class: 'grow', onclick: () => editEvent(e) },
        el('div', { class: 'title' }, k ? el('span', { class: 'kind k-' + e.kind }, k.icon + ' ' + k.label) : null, e.title),
        el('div', { class: 'meta' },
          multi ? el('span', {}, `${fmtShort(evStart(e))} – ${fmtShort(evEnd(e))}`) : null,
          e.location ? el('span', {}, '📍 ' + e.location) : null,
          chip(e.module_id))));
  }

  function quickAdd(defaultDate) {
    const title = el('input', { id: 'qa', type: 'text', placeholder: 'Was ist zu tun?', 'aria-label': 'Neue Aufgabe', autocomplete: 'off' });
    const date = el('input', { type: 'date', value: defaultDate || '', 'aria-label': 'Bis wann', title: 'Bis wann?' });
    const m = moduleSelect('', 'Kein Modul');
    return el('form', { class: 'quick', onsubmit: async e => {
      e.preventDefault();
      const t = title.value.trim();
      if (!t) return;
      title.value = '';
      await dbInsert('tasks', { title: t, due_date: date.value || null, module_id: m.value || null });
      const q = $('#qa'); if (q) q.focus();
    } }, title, el('label', { class: 'qa-date' }, el('span', {}, 'bis'), date), m, el('button', { class: 'btn', type: 'submit' }, 'Hinzufügen'));
  }

  /* ---------- Bearbeiten-Dialoge ---------- */
  function editTask(t, defaults) {
    openModal({
      title: t ? 'Aufgabe bearbeiten' : 'Neue Aufgabe',
      fields: [
        { key: 'title', label: 'Titel', value: t ? t.title : '', required: true },
        { key: 'notes', label: 'Notizen', type: 'textarea', value: t ? t.notes : '' },
        { key: 'due_date', label: 'Fällig am', type: 'date', value: t ? t.due_date : (defaults && defaults.due_date) || '', pair: true },
        { key: 'priority', label: 'Priorität', type: 'select', value: t ? t.priority : 2, options: [[1, '❗ Hoch'], [2, 'Normal'], [3, 'Niedrig']] },
        { key: 'module_id', label: 'Modul', type: 'select', value: t ? t.module_id : (defaults && defaults.module_id) || '', options: moduleOptions() }
      ],
      onSave: async v => {
        const row = { title: v.title, notes: v.notes || null, due_date: v.due_date || null, priority: Number(v.priority), module_id: v.module_id || null };
        if (t) await dbUpdate('tasks', t.id, row); else await dbInsert('tasks', row);
      },
      onDelete: t ? () => dbDelete('tasks', t.id) : null,
      deleteConfirm: 'Aufgabe löschen?'
    });
  }

  function editEvent(e, date, kind) {
    const startD = e ? evStart(e) : date || todayS();
    const endD = e ? evEnd(e) : '';
    openModal({
      title: e ? 'Termin bearbeiten' : 'Neuer Termin',
      fields: [
        { key: 'title', label: 'Titel', value: e ? e.title : '', required: true, placeholder: 'z. B. Klausur Mathe 1' },
        { key: 'kind', label: 'Typ', type: 'select', value: e ? (e.kind || 'termin') : (kind || 'termin'), options: Object.entries(KINDS).map(([k, x]) => [k, x.icon + ' ' + x.label + (k === 'klausur' ? ' (sehr wichtig)' : k === 'abgabe' ? ' (wichtig)' : '')]) },
        { key: 'all_day', label: 'Ganztägig', type: 'checkbox', value: e ? e.all_day : false },
        { key: 'date', label: 'Datum', type: 'date', value: startD, required: true, pair: true },
        { key: 'to', label: 'Bis (optional)', type: 'date', value: endD && endD !== startD ? endD : '' },
        { key: 'start', label: 'Beginn', type: 'time', value: e && !e.all_day ? timeVal(e.start_at) : '09:00', pair: true },
        { key: 'end', label: 'Ende', type: 'time', value: e && !e.all_day && e.end_at ? timeVal(e.end_at) : '' },
        { key: 'location', label: 'Ort', value: e ? e.location : '' },
        { key: 'module_id', label: 'Modul', type: 'select', value: e ? e.module_id : '', options: moduleOptions() }
      ],
      onInput: (inp, v) => { inp.start.disabled = inp.end.disabled = v.all_day; },
      onSave: async v => {
        const toD = v.to || v.date;
        let start, end;
        if (v.all_day) {
          start = new Date(`${v.date}T00:00`); end = new Date(`${toD}T23:59`);
        } else {
          start = new Date(`${v.date}T${v.start || '09:00'}`);
          end = v.end ? new Date(`${toD}T${v.end}`) : (v.to ? new Date(`${toD}T${v.start || '09:00'}`) : null);
        }
        if (end && end < start) return 'Das Ende liegt vor dem Beginn.';
        const row = { title: v.title, kind: v.kind || 'termin', start_at: start.toISOString(), end_at: end ? end.toISOString() : null, all_day: v.all_day, location: v.location || null, module_id: v.module_id || null };
        if (e) await dbUpdate('events', e.id, row); else await dbInsert('events', row);
        S.calSel = v.date; S.calMonth = monthStart(v.date);
      },
      onDelete: e ? () => dbDelete('events', e.id) : null,
      deleteConfirm: 'Termin löschen?'
    });
  }

  function editStudy(s, defaults) {
    openModal({
      title: s ? 'Lerneinheit bearbeiten' : 'Neue Lerneinheit',
      fields: [
        { key: 'title', label: 'Was lernst du?', value: s ? s.title : '', required: true },
        { key: 'planned_date', label: 'Geplant am', type: 'date', value: s ? s.planned_date : (defaults && defaults.planned_date) || todayS(), pair: true },
        { key: 'duration_min', label: 'Dauer (Min.)', type: 'number', value: s ? s.duration_min : 45, min: 5, step: 5 },
        { key: 'module_id', label: 'Modul', type: 'select', value: s ? s.module_id : '', options: moduleOptions() }
      ],
      onSave: async v => {
        const row = { title: v.title, planned_date: v.planned_date || null, duration_min: v.duration_min, module_id: v.module_id || null };
        if (s) await dbUpdate('study_items', s.id, row); else await dbInsert('study_items', row);
      },
      onDelete: s ? () => dbDelete('study_items', s.id) : null,
      deleteConfirm: 'Lerneinheit löschen?'
    });
  }

  function editModule(m) {
    openModal({
      title: m ? 'Modul bearbeiten' : 'Neues Modul',
      fields: [
        { key: 'name', label: 'Name', value: m ? m.name : '', required: true, placeholder: 'z. B. BW-A' },
        { key: 'color', label: 'Farbe', type: 'color', value: m ? m.color : COLORS[S.data.modules.length % COLORS.length] },
        { key: 'notebooklm_url', label: 'Link zum NotebookLM-Notebook', value: m ? m.notebooklm_url : '', placeholder: 'https://notebooklm.google.com/notebook/…' }
      ],
      onSave: async v => {
        let url = v.notebooklm_url;
        if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
        const row = { name: v.name, color: v.color, notebooklm_url: url || null };
        if (m) await dbUpdate('modules', m.id, row); else await dbInsert('modules', row);
      },
      onDelete: m ? () => dbDelete('modules', m.id) : null,
      deleteConfirm: 'Modul löschen? Aufgaben, Notizen und Dateien bleiben erhalten, verlieren nur die Zuordnung.'
    });
  }

  function editFile(f) {
    openModal({
      title: 'Datei bearbeiten',
      fields: [
        { key: 'name', label: 'Name', value: f.name, required: true },
        { key: 'category', label: 'Art', type: 'select', value: f.category || 'sonstiges', options: Object.entries(FILE_CATS) },
        { key: 'module_id', label: 'Modul', type: 'select', value: f.module_id, options: moduleOptions() }
      ],
      onSave: async v => { await dbUpdate('files', f.id, { name: v.name, category: v.category || 'sonstiges', module_id: v.module_id || null }); },
      onDelete: async () => {
        const { error } = await sb.storage.from(BUCKET).remove([f.storage_path]);
        if (error) { fail(error); return; }
        await dbDelete('files', f.id);
      },
      deleteConfirm: 'Datei endgültig löschen?'
    });
  }

  /* ---------- Ansicht: Heute ---------- */
  function upcomingImportant(fromDay) {
    return S.data.events.filter(e => isImportant(e) && evStart(e) >= fromDay)
      .sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
  }
  function nextEvent() {
    const now = new Date();
    return S.data.events
      .filter(e => (e.all_day ? evEnd(e) >= todayS() : new Date(e.end_at || e.start_at) >= now))
      .sort((a, b) => new Date(a.start_at) - new Date(b.start_at))[0];
  }
  function stat(n, label, href, cls) {
    return el('a', { class: 'stat' + (cls ? ' ' + cls : ''), href }, el('b', {}, n), el('span', {}, label));
  }
  function viewHeute() {
    const t = todayS(), tm = addDays(t, 1);
    const tasks = S.data.tasks.filter(x => !x.done && x.due_date && x.due_date <= t).sort(byDue);
    const overdue = tasks.filter(x => x.due_date < t).length;
    const study = S.data.study_items.filter(x => !x.done && x.planned_date && x.planned_date <= t)
      .sort((a, b) => a.planned_date.localeCompare(b.planned_date));
    const evToday = eventsOn(t), evTomorrow = eventsOn(tm);
    const nx = nextEvent();
    const imp = upcomingImportant(t);
    const soon = imp.filter(e => daysUntil(evStart(e)) <= 14);
    const h = new Date().getHours();
    const greet = h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend';
    return el('div', {},
      el('p', { class: 'hello' }, greet + '! ', el('span', {}, fmtLong(t))),
      el('div', { class: 'stats' },
        stat(tasks.length, overdue ? `Aufgaben (${overdue} überfällig)` : 'Aufgaben heute', '#aufgaben', overdue ? 'red' : ''),
        stat(evToday.length, evToday.length === 1 ? 'Termin heute' : 'Termine heute', '#kalender'),
        imp.length ? stat(dayCount(evStart(imp[0])), 'bis ' + (KINDS[imp[0].kind] || {}).label + ': ' + imp[0].title, '#klausuren', daysUntil(evStart(imp[0])) <= 7 ? 'red' : '')
          : stat('–', 'keine Klausur geplant', '#klausuren')),
      nx ? el('section', { class: 'card next', onclick: () => editEvent(nx) },
        el('div', { class: 'next-lbl' }, 'Als Nächstes'),
        el('div', { class: 'next-title' }, nx.kind && nx.kind !== 'termin' ? (KINDS[nx.kind] || {}).icon + ' ' : '', nx.title),
        el('div', { class: 'meta' },
          el('span', {}, relDay(evStart(nx)) + (nx.all_day ? ', ganztägig' : ', ' + fmtTime(nx.start_at) + ' Uhr')),
          nx.location ? el('span', {}, '📍 ' + nx.location) : null, chip(nx.module_id))) : null,
      soon.length ? card('Bald wichtig', soon.slice(0, 4).map(examRow), el('a', { class: 'btn small sec', href: '#klausuren' }, 'Alle')) : null,
      card('Zu erledigen', [
        quickAdd(t),
        tasks.length ? tasks.map(taskRow) : hint('Nichts offen für heute. 🎉')
      ], el('a', { class: 'btn small sec', href: '#aufgaben' }, 'Alle')),
      card('Termine', [
        evToday.length ? evToday.map(eventRow) : hint('Heute keine Termine.'),
        evTomorrow.length ? [el('div', { class: 'group-title' }, 'Morgen'), evTomorrow.map(eventRow)] : null
      ], el('button', { class: 'btn small sec', onclick: () => editEvent(null, t) }, '+ Termin')),
      study.length ? card('Lernplan heute', study.map(studyRow),
        el('button', { class: 'btn small sec', onclick: () => editStudy(null, { planned_date: t }) }, '+ Einheit')) : null);
  }

  /* ---------- Ansicht: Klausuren ---------- */
  function examRow(e) {
    const d = evStart(e), n = daysUntil(d);
    const k = KINDS[e.kind] || KINDS.termin;
    return el('div', { class: 'row exam k-' + e.kind + (n < 0 ? ' past' : '') },
      el('div', { class: 'count' + (n >= 0 && n <= 7 ? ' soon' : '') }, n >= 0 ? el('b', {}, n === 0 ? '!' : n) : '✓', el('span', {}, n === 0 ? 'heute' : n === 1 ? 'Tag' : n > 0 ? 'Tage' : '')),
      el('div', { class: 'grow', onclick: () => editEvent(e) },
        el('div', { class: 'title' }, el('span', { class: 'kind k-' + e.kind }, k.icon + ' ' + k.label), e.title),
        el('div', { class: 'meta' },
          el('span', {}, fmtShort(d) + (e.all_day ? '' : ', ' + fmtTime(e.start_at) + ' Uhr') + ' · ' + countdown(d)),
          e.location ? el('span', {}, '📍 ' + e.location) : null, chip(e.module_id))));
  }
  function viewKlausuren() {
    const t = todayS();
    const all = S.data.events.filter(isImportant).sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
    const up = all.filter(e => evStart(e) >= t);
    const past = all.filter(e => evStart(e) < t).reverse();
    const first = up[0];
    return el('div', {},
      el('div', { class: 'day-actions', style: 'margin:-4px 0 14px' },
        el('button', { class: 'btn', onclick: () => editEvent(null, t, 'klausur') }, '+ Klausur'),
        el('button', { class: 'btn sec', onclick: () => editEvent(null, t, 'abgabe') }, '+ Abgabe')),
      first ? el('section', { class: 'card hero k-' + first.kind, onclick: () => editEvent(first) },
        el('div', { class: 'next-lbl' }, 'Als Nächstes'),
        el('div', { class: 'hero-count' }, countdown(evStart(first))),
        el('div', { class: 'next-title' }, (KINDS[first.kind] || {}).label + ': ' + first.title),
        el('div', { class: 'meta' }, fmtLong(evStart(first)) + (first.all_day ? '' : ', ' + fmtTime(first.start_at) + ' Uhr'),
          first.location ? el('span', {}, '📍 ' + first.location) : null, chip(first.module_id))) : null,
      card('Anstehend', up.length ? up.map(examRow) : hint('Keine Klausuren oder Abgaben eingetragen. Leg oben eine an, oder wähle bei einem Termin den Typ „Klausur“ oder „Abgabe“.')),
      past.length ? el('details', { class: 'card' }, el('summary', {}, `Vergangen (${past.length})`), past.map(examRow)) : null);
  }

  /* ---------- Ansicht: Aufgaben ---------- */
  function viewAufgaben() {
    const t = todayS();
    const filtered = S.data.tasks.filter(x => !S.taskMod || x.module_id === S.taskMod);
    const open = filtered.filter(x => !x.done).sort(byDue);
    const done = filtered.filter(x => x.done).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const groups = [
      ['Überfällig', open.filter(x => x.due_date && x.due_date < t), 'red'],
      ['Heute', open.filter(x => x.due_date === t)],
      ['Demnächst', open.filter(x => x.due_date && x.due_date > t)],
      ['Ohne Datum', open.filter(x => !x.due_date)]
    ];
    const fsel = moduleSelect(S.taskMod, 'Alle Module', e => { S.taskMod = e.target.value; render(); });
    const box = el('div', { class: 'card' }, quickAdd(''),
      el('div', { class: 'filters' }, fsel,
        el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: S.showDone, onchange: e => { S.showDone = e.target.checked; render(); } }), 'Erledigte zeigen')),
      open.length ? null : hint('Keine offenen Aufgaben.'),
      groups.filter(g => g[1].length).map(([name, list, cls]) => [el('div', { class: 'group-title ' + (cls || '') }, name), list.map(taskRow)]),
      S.showDone && done.length ? [el('div', { class: 'group-title' }, 'Erledigt'), done.map(taskRow)] : null);
    return box;
  }

  /* ---------- Ansicht: Kalender ---------- */
  function viewKalender() {
    const m = S.calMonth, first = parse(m);
    const offset = (first.getDay() + 6) % 7;
    const gridStart = addDays(m, -offset);
    const t = todayS();
    const title = first.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    const shift = n => {
      const d = parse(m); d.setMonth(d.getMonth() + n, 1);
      S.calMonth = ymd(d);
      S.calSel = monthStart(t) === S.calMonth ? t : S.calMonth;
      render();
    };
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = addDays(gridStart, i);
      const ev = eventsOn(d);
      const tk = S.data.tasks.filter(x => !x.done && x.due_date === d);
      const st = S.data.study_items.filter(x => !x.done && x.planned_date === d);
      const items = [
        ...ev.map(e => el('span', { class: 'cal-ev k-' + (e.kind || 'termin'), style: `--c:${(mod(e.module_id) || {}).color || 'var(--acc)'}` },
          (isImportant(e) ? KINDS[e.kind].icon + ' ' : '') + (e.all_day ? '' : fmtTime(e.start_at) + ' ') + e.title)),
        ...tk.map(x => el('span', { class: 'cal-ev tk' }, '☐ ' + x.title)),
        ...st.map(x => el('span', { class: 'cal-ev st' }, '📖 ' + x.title))
      ];
      const more = items.length > 3 ? el('span', { class: 'cal-more' }, '+' + (items.length - 3)) : null;
      cells.push(el('button', {
        class: 'cal-cell' + (d.slice(0, 7) !== m.slice(0, 7) ? ' other' : '') + (d === t ? ' today' : '') + (d === S.calSel ? ' sel' : '') + (ev.some(isImportant) ? ' has-imp' : ''),
        'aria-label': fmtLong(d), onclick: () => { S.calSel = d; render(); }
      }, el('span', { class: 'num' }, parse(d).getDate()), el('span', { class: 'cal-items' }, items.slice(0, 3), more)));
    }
    const sel = S.calSel;
    const evs = eventsOn(sel);
    const tks = S.data.tasks.filter(x => x.due_date === sel).sort(byDue);
    const sts = S.data.study_items.filter(x => x.planned_date === sel);
    const empty = !evs.length && !tks.length && !sts.length;
    return el('div', { class: 'cal-layout' },
      el('section', { class: 'card' },
        el('div', { class: 'cal-head' },
          el('button', { class: 'ghost', 'aria-label': 'Voriger Monat', onclick: () => shift(-1) }, '‹'),
          el('h2', {}, title),
          el('button', { class: 'ghost', onclick: () => { S.calMonth = monthStart(t); S.calSel = t; render(); } }, 'Heute'),
          el('button', { class: 'ghost', 'aria-label': 'Nächster Monat', onclick: () => shift(1) }, '›')),
        el('div', { class: 'cal-grid' },
          ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(x => el('div', { class: 'cal-dow' }, x)), cells)),
      el('section', { class: 'card' },
        el('div', { class: 'card-head' }, el('h2', {}, fmtLong(sel))),
        empty ? hint('Nichts eingetragen.') : null,
        evs.map(eventRow),
        tks.length ? [el('div', { class: 'group-title' }, 'Aufgaben fällig'), tks.map(taskRow)] : null,
        sts.length ? [el('div', { class: 'group-title' }, 'Lernplan'), sts.map(studyRow)] : null,
        el('div', { class: 'day-actions' },
          el('button', { class: 'btn small', onclick: () => editEvent(null, sel) }, '+ Termin'),
          el('button', { class: 'btn small sec', onclick: () => editEvent(null, sel, 'klausur') }, '+ Klausur'),
          el('button', { class: 'btn small sec', onclick: () => editTask(null, { due_date: sel }) }, '+ Aufgabe'),
          el('button', { class: 'btn small sec', onclick: () => editStudy(null, { planned_date: sel }) }, '+ Lernen'))));
  }

  /* ---------- Ansicht: Notizen ---------- */
  function noteSnippet(n) { return (n.content || '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Leer'; }
  function noteItem(n) {
    return el('button', { class: 'note-item' + (n.id === S.noteSel ? ' active' : ''), 'data-note': n.id, onclick: () => { S.noteSel = n.id; render(); } },
      el('span', { class: 'nt' }, n.title || 'Ohne Titel'),
      el('span', { class: 'ns' }, noteSnippet(n)),
      chip(n.module_id));
  }
  async function newNote() {
    const row = await dbInsert('notes', { title: '', content: '', module_id: S.noteMod || null });
    if (row) { S.noteSel = row.id; render(); const b = $('.note-title'); if (b) b.focus(); }
  }
  function noteEditor(n) {
    const title = el('input', { class: 'note-title', type: 'text', value: n.title, placeholder: 'Titel', 'aria-label': 'Titel' });
    const m = moduleSelect(n.module_id || '', 'Kein Modul');
    const body = el('textarea', { class: 'note-body', placeholder: 'Schreib los …', 'aria-label': 'Notiz', value: n.content });
    const status = el('span', { class: 'note-status' }, '');
    let timer;
    const save = () => {
      status.textContent = 'Speichert …';
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const patch = { title: title.value, content: body.value, module_id: m.value || null, updated_at: new Date().toISOString() };
        const cur = S.data.notes.find(x => x.id === n.id);
        if (cur) Object.assign(cur, patch);
        const { error } = await sb.from('notes').update(patch).eq('id', n.id);
        if (error) { status.textContent = 'Fehler beim Speichern'; fail(error); return; }
        status.textContent = 'Gespeichert ✓';
        const item = $(`[data-note="${n.id}"]`);
        if (item && cur) { $('.nt', item).textContent = cur.title || 'Ohne Titel'; $('.ns', item).textContent = noteSnippet(cur); }
      }, 700);
    };
    [title, body].forEach(i => i.addEventListener('input', save));
    m.addEventListener('change', save);
    return el('div', { class: 'note-editor' },
      el('div', { class: 'note-bar' },
        el('button', { class: 'ghost back', onclick: () => { S.noteSel = null; render(); } }, '‹ Zurück'),
        m, status,
        el('button', { class: 'btn danger small', onclick: async () => {
          if (confirm('Notiz löschen?')) { S.noteSel = null; await dbDelete('notes', n.id); }
        } }, 'Löschen')),
      title, body);
  }
  function viewNotizen() {
    const sel = S.data.notes.find(x => x.id === S.noteSel);
    if (!sel) S.noteSel = null;
    const items = el('div', {});
    const fill = () => {
      const q = S.noteQ.toLowerCase();
      const list = S.data.notes
        .filter(n => (!q || (n.title + ' ' + n.content).toLowerCase().includes(q)) && (!S.noteMod || n.module_id === S.noteMod))
        .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
      items.replaceChildren(...(list.length ? list.map(noteItem) : [hint('Keine Notizen.')]));
    };
    fill();
    const search = el('input', { type: 'search', placeholder: 'Suchen …', value: S.noteQ, 'aria-label': 'Notizen durchsuchen', oninput: e => { S.noteQ = e.target.value; fill(); } });
    const msel = moduleSelect(S.noteMod, 'Alle Module', e => { S.noteMod = e.target.value; fill(); });
    return el('div', { class: 'notes' + (sel ? ' has-sel' : '') },
      el('div', { class: 'note-list' },
        el('div', { class: 'note-tools' }, search, el('button', { class: 'btn', onclick: newNote }, '+ Neu')),
        el('div', { class: 'note-tools' }, msel), items),
      sel ? noteEditor(sel) : el('div', { class: 'note-editor empty' }, 'Wähle links eine Notiz oder lege eine neue an.'));
  }

  /* ---------- Ansicht: Lernplan ---------- */
  function viewLernplan() {
    const t = todayS(), ws = weekStart(t), we = addDays(ws, 6);
    const week = S.data.study_items.filter(x => x.planned_date && x.planned_date >= ws && x.planned_date <= we);
    const wDone = week.filter(x => x.done).length;
    const minDone = week.filter(x => x.done).reduce((a, x) => a + (x.duration_min || 0), 0);
    const all = S.data.study_items.slice().sort((a, b) => (a.planned_date || '9999').localeCompare(b.planned_date || '9999'));
    const list = all.filter(x => S.studyDone || !x.done);
    const overdue = list.filter(x => !x.done && x.planned_date && x.planned_date < t);
    const rest = list.filter(x => !overdue.includes(x));
    const byDate = {};
    rest.forEach(x => { (byDate[x.planned_date || ''] = byDate[x.planned_date || ''] || []).push(x); });
    const dates = Object.keys(byDate).sort((a, b) => (a || '9999').localeCompare(b || '9999'));
    return el('div', {},
      card('Diese Woche', [
        el('div', { class: 'meta' }, `${wDone} von ${week.length} Einheiten erledigt`, minDone ? ` · ${minDone} Min. gelernt` : ''),
        el('div', { class: 'progress' }, el('div', { style: `width:${week.length ? Math.round(wDone / week.length * 100) : 0}%` }))
      ], el('button', { class: 'btn small', onclick: () => editStudy(null) }, '+ Einheit')),
      el('div', { class: 'card' },
        el('div', { class: 'filters' }, el('label', { class: 'check' },
          el('input', { type: 'checkbox', checked: S.studyDone, onchange: e => { S.studyDone = e.target.checked; render(); } }), 'Erledigte zeigen')),
        !list.length ? hint('Noch nichts geplant. Lege oben eine Lerneinheit an.') : null,
        overdue.length ? [el('div', { class: 'group-title red' }, 'Überfällig'), overdue.map(studyRow)] : null,
        dates.map(d => {
          const items = byDate[d];
          const mins = items.reduce((a, x) => a + (x.duration_min || 0), 0);
          return [el('div', { class: 'group-title' }, (d ? relDay(d) : 'Ohne Datum') + (mins ? ` · ${mins} Min.` : '')), items.map(studyRow)];
        })));
  }

  /* ---------- Ansicht: Dateien ---------- */
  function fileIcon(mime, name) {
    const x = (mime || '') + ' ' + (name || '').toLowerCase();
    if (/pdf/.test(x)) return '📄';
    if (/image/.test(x)) return '🖼️';
    if (/video/.test(x)) return '🎞️';
    if (/audio/.test(x)) return '🎧';
    if (/zip|rar|7z/.test(x)) return '🗜️';
    if (/word|\.docx?|presentation|\.pptx?|sheet|\.xlsx?|csv|text/.test(x)) return '📝';
    return '📎';
  }
  async function uploadFiles(files, moduleId, category) {
    let ok = 0;
    for (const f of files) {
      toast(`Lade „${f.name}“ hoch …`, '', 0);
      const path = `${S.user.id}/${crypto.randomUUID()}-${f.name.replace(/[^\w.\-]+/g, '_')}`;
      const up = await sb.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined });
      if (up.error) { fail(up.error); continue; }
      const row = await dbInsert('files', { name: f.name, storage_path: path, size_bytes: f.size, mime_type: f.type || null, module_id: moduleId || null, category: category || 'sonstiges' });
      if (row) ok++; else await sb.storage.from(BUCKET).remove([path]);
    }
    if (ok) toast(ok === 1 ? 'Datei hochgeladen ✓' : `${ok} Dateien hochgeladen ✓`);
  }
  async function openFile(f) {
    const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    // Im Browser vorab ein Fenster öffnen (Popup-Schutz), in der Android-App direkt die Adresse öffnen
    const w = native ? null : window.open('', '_blank');
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(f.storage_path, 300);
    if (error) { if (w) w.close(); fail(error); return; }
    if (native) { window.open(data.signedUrl, '_system'); return; }
    if (w) w.location.href = data.signedUrl; else location.href = data.signedUrl;
  }
  function viewDateien() {
    const files = S.data.files.filter(f => (!S.fileMod || f.module_id === S.fileMod) && (!S.fileCat || (f.category || 'sonstiges') === S.fileCat))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const input = el('input', { type: 'file', multiple: true, class: 'hidden', onchange: e => { uploadFiles([...e.target.files], S.fileMod, S.fileCat); e.target.value = ''; } });
    const msel = moduleSelect(S.fileMod, 'Alle Module', e => { S.fileMod = e.target.value; render(); });
    const csel = el('select', { onchange: e => { S.fileCat = e.target.value; render(); } },
      el('option', { value: '' }, 'Alle Arten'), Object.entries(FILE_CATS).map(([k, l]) => el('option', { value: k }, l)));
    csel.value = S.fileCat;
    const m = mod(S.fileMod);
    const wrap = el('div', { class: 'dropzone' },
      el('div', { class: 'card' },
        el('div', { class: 'filters' }, msel, csel,
          el('button', { class: 'btn', onclick: () => input.click() }, '⬆ Hochladen'),
          m && m.notebooklm_url ? el('a', { class: 'btn sec', href: m.notebooklm_url, target: '_blank', rel: 'noopener' }, '📓 NotebookLM') : null, input),
        el('p', { class: 'hint' }, S.fileMod ? 'Neue Dateien landen in diesem Modul. Du kannst sie auch hierher ziehen.' : 'Wähle ein Modul, damit neue Dateien direkt zugeordnet werden.'),
        files.length ? files.map(f => el('div', { class: 'row' },
          el('div', { class: 'file-ic' }, fileIcon(f.mime_type, f.name)),
          el('div', { class: 'grow', onclick: () => openFile(f) },
            el('div', { class: 'title' }, f.name),
            el('div', { class: 'meta' }, f.category && f.category !== 'sonstiges' ? el('span', { class: 'chip' }, FILE_CATS[f.category]) : null, fmtSize(f.size_bytes), f.created_at ? new Date(f.created_at).toLocaleDateString('de-DE') : null, chip(f.module_id))),
          el('button', { class: 'ghost', 'aria-label': 'Bearbeiten', onclick: () => editFile(f) }, '⋯'))) : hint('Noch keine Dateien.')));
    wrap.addEventListener('dragover', e => { e.preventDefault(); wrap.classList.add('drag'); });
    wrap.addEventListener('dragleave', () => wrap.classList.remove('drag'));
    wrap.addEventListener('drop', e => {
      e.preventDefault(); wrap.classList.remove('drag');
      if (e.dataTransfer && e.dataTransfer.files.length) uploadFiles([...e.dataTransfer.files], S.fileMod, S.fileCat);
    });
    return wrap;
  }

  /* ---------- Ansicht: Module ---------- */
  function modFileList(m, cat, label) {
    const files = S.data.files.filter(f => f.module_id === m.id && (f.category || 'sonstiges') === cat)
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const input = el('input', { type: 'file', multiple: true, class: 'hidden', onchange: e => { uploadFiles([...e.target.files], m.id, cat); e.target.value = ''; } });
    return el('div', { class: 'mod-sec' },
      el('div', { class: 'mod-sec-head' }, el('span', {}, `${label} (${files.length})`),
        el('button', { class: 'ghost small', onclick: () => input.click(), title: label + ' hochladen' }, '+ hochladen'), input),
      files.slice(0, 4).map(f => el('button', { class: 'mod-file', onclick: () => openFile(f) }, fileIcon(f.mime_type, f.name) + ' ' + f.name)),
      files.length > 4 ? el('a', { class: 'mod-more', href: '#dateien', onclick: () => { S.fileMod = m.id; } }, `alle ${files.length} anzeigen`) : null);
  }
  function viewModule() {
    const t = todayS();
    const mods = S.data.modules.slice().sort((a, b) => a.name.localeCompare(b.name));
    return el('div', {},
      el('p', { style: 'margin-top:-6px' }, el('button', { class: 'btn', onclick: () => editModule(null) }, '+ Neues Modul')),
      mods.length ? el('div', { class: 'mod-grid' }, mods.map(m => {
        const open = S.data.tasks.filter(x => x.module_id === m.id && !x.done).sort(byDue);
        const exam = S.data.events.filter(e => e.module_id === m.id && isImportant(e) && evStart(e) >= t)
          .sort((a, b) => new Date(a.start_at) - new Date(b.start_at))[0];
        const notes = S.data.notes.filter(n => n.module_id === m.id).length;
        return el('section', { class: 'card mod-card', style: `--c:${m.color || '#6366f1'}` },
          el('div', { class: 'mod-top' },
            el('h3', {}, m.name),
            el('button', { class: 'ghost small', onclick: () => editModule(m), 'aria-label': 'Modul bearbeiten' }, '✎')),
          exam ? el('div', { class: 'mod-exam k-' + exam.kind + (daysUntil(evStart(exam)) <= 7 ? ' soon' : ''), onclick: () => editEvent(exam) },
            (KINDS[exam.kind] || {}).icon + ' ' + (KINDS[exam.kind] || {}).label + ' ' + countdown(evStart(exam)) + ' · ' + fmtShort(evStart(exam))) : null,
          el('div', { class: 'mod-sec' },
            el('div', { class: 'mod-sec-head' }, el('span', {}, `Steht an (${open.length})`),
              el('button', { class: 'ghost small', onclick: () => editTask(null, { module_id: m.id }), title: 'Aufgabe anlegen' }, '+ Aufgabe')),
            open.length ? open.slice(0, 3).map(x => el('div', { class: 'mod-task', onclick: () => editTask(x) },
              '☐ ' + x.title, x.due_date ? el('span', { class: x.due_date < t ? 'overdue' : '' }, ' · ' + relDay(x.due_date)) : null)) : el('div', { class: 'hint', style: 'padding:2px 0' }, 'Nichts offen.')),
          modFileList(m, 'skript', 'Skripte'),
          modFileList(m, 'uebung', 'Übungsaufgaben'),
          el('div', { class: 'mod-actions' },
            m.notebooklm_url ? el('a', { class: 'btn', href: m.notebooklm_url, target: '_blank', rel: 'noopener' }, '📓 NotebookLM')
              : el('button', { class: 'btn sec', onclick: () => editModule(m) }, '📓 NotebookLM-Link hinzufügen'),
            el('a', { class: 'ghost', href: '#notizen', onclick: () => { S.noteMod = m.id; } }, `Notizen (${notes})`)));
      })) : hint('Lege dein erstes Modul an, zum Beispiel ein Uni-Fach. Dann siehst du hier pro Fach, was ansteht, deine Skripte und Übungen und den NotebookLM-Link.'));
  }

  /* ---------- Ansicht: Mehr ---------- */
  function viewMehr() {
    return el('div', {},
      el('div', { class: 'more-grid' }, VIEWS.filter(v => !v.main && v.id !== 'mehr').map(v =>
        el('a', { class: 'card more-item', href: '#' + v.id }, el('span', { class: 'ic' }, v.icon), el('span', {}, v.label)))),
      card('Darstellung', themeSwitch()),
      card('Konto', [el('p', { class: 'hint', style: 'padding-top:0' }, 'Angemeldet als ' + (S.user.email || '')),
        el('button', { class: 'btn danger', onclick: logout }, 'Abmelden')]));
  }

  /* ---------- Rahmen, Navigation ---------- */
  const VIEWS = [
    { id: 'heute', label: 'Heute', icon: '🏠', fn: viewHeute, main: true },
    { id: 'kalender', label: 'Kalender', icon: '📅', fn: viewKalender, main: true },
    { id: 'aufgaben', label: 'To-Do', icon: '✅', fn: viewAufgaben, main: true },
    { id: 'klausuren', label: 'Klausuren', icon: '🎯', fn: viewKlausuren, main: true },
    { id: 'module', label: 'Module', icon: '📚', fn: viewModule },
    { id: 'notizen', label: 'Notizen', icon: '📝', fn: viewNotizen },
    { id: 'lernplan', label: 'Lernplan', icon: '📖', fn: viewLernplan },
    { id: 'dateien', label: 'Dateien', icon: '📁', fn: viewDateien },
    { id: 'mehr', label: 'Mehr', icon: '☰', fn: viewMehr }
  ];
  function readHash() {
    const h = location.hash.slice(1);
    S.view = VIEWS.some(v => v.id === h) ? h : 'heute';
  }
  function navItem(v) {
    return el('a', { class: 'nav-item' + (v.main ? '' : v.id === 'mehr' ? ' only-mobile' : ' only-desk'), href: '#' + v.id, 'data-v': v.id },
      el('span', { class: 'ic' }, v.icon), el('span', { class: 'lb' }, v.label));
  }
  function openAddMenu() {
    const t = todayS();
    const pick = fn => () => { bg.remove(); fn(); };
    const bg = el('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) bg.remove(); } },
      el('div', { class: 'modal add-menu', role: 'dialog', 'aria-modal': 'true' },
        el('h2', {}, 'Was möchtest du eintragen?'),
        el('button', { class: 'add-opt', onclick: pick(() => editTask(null, { due_date: '' })) }, '✅ Aufgabe'),
        el('button', { class: 'add-opt', onclick: pick(() => editEvent(null, S.view === 'kalender' ? S.calSel : t)) }, '📅 Termin'),
        el('button', { class: 'add-opt', onclick: pick(() => editEvent(null, t, 'klausur')) }, '🎯 Klausur oder Abgabe'),
        el('button', { class: 'add-opt', onclick: pick(async () => { location.hash = '#notizen'; await newNote(); }) }, '📝 Notiz'),
        el('button', { class: 'ghost', style: 'width:100%;margin-top:6px', onclick: () => bg.remove() }, 'Abbrechen')));
    document.body.append(bg);
  }
  function buildShell() {
    $('#app').replaceChildren(el('div', { class: 'shell' },
      el('nav', { class: 'side', 'aria-label': 'Hauptmenü' },
        el('div', { class: 'brand' }, '📋 Organizer'),
        VIEWS.filter(v => v.main).map(navItem),
        el('div', { class: 'nav-sep only-desk' }, 'Uni & mehr'),
        VIEWS.filter(v => !v.main).map(navItem),
        el('div', { class: 'side-foot only-desk' },
          el('button', { class: 'ghost', onclick: logout }, 'Abmelden'))),
      el('main', {},
        el('header', { class: 'top' },
          el('h1', { id: 'title' }), el('span', { class: 'spacer' }),
          el('span', { id: 'sync', class: 'sync', title: 'Nicht live verbunden' }),
          el('button', { id: 'themeBtn', class: 'ghost icon-btn', onclick: cycleTheme, 'aria-label': 'Hell oder dunkel' })),
        el('div', { id: 'view' })),
      el('button', { class: 'fab', onclick: openAddMenu, 'aria-label': 'Neu eintragen', title: 'Neu eintragen' }, '+')));
    applyTheme(getTheme());
  }
  function render() {
    if (!S.user || !$('#view')) return;
    const v = VIEWS.find(x => x.id === S.view) || VIEWS[0];
    document.querySelectorAll('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.v === v.id || (a.dataset.v === 'mehr' && !v.main)));
    $('#title').textContent = v.label;
    document.title = v.label + ' · Organizer';
    $('#view').replaceChildren(v.fn());
  }
  window.addEventListener('hashchange', () => { readHash(); render(); window.scrollTo(0, 0); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && S.user) loadAll().then(scheduleRender);
  });

  /* ---------- Anmeldung ---------- */
  const AUTH_ERR = {
    'Invalid login credentials': 'E-Mail oder Passwort stimmt nicht.',
    'Email not confirmed': 'Die E-Mail-Adresse ist noch nicht bestätigt. Schau in dein Postfach.',
    'User already registered': 'Zu dieser E-Mail gibt es schon ein Konto. Melde dich an.',
    'Signups not allowed for this instance': 'Neue Konten sind in Supabase abgeschaltet.'
  };
  function showLogin(infoMsg) {
    S.user = null;
    if (S.channel) { sb.removeChannel(S.channel); S.channel = null; }
    let signup = false;
    const email = el('input', { type: 'email', placeholder: 'E-Mail', autocomplete: 'email', 'aria-label': 'E-Mail' });
    const pw = el('input', { type: 'password', placeholder: 'Passwort (mind. 6 Zeichen)', autocomplete: 'current-password', 'aria-label': 'Passwort' });
    const msg = el('p', { class: 'err' }, '');
    const info = el('p', { class: 'info' }, infoMsg || '');
    const go = el('button', { class: 'btn', type: 'submit' }, 'Anmelden');
    const toggle = el('button', { class: 'link', type: 'button' }, 'Noch kein Konto? Konto erstellen');
    toggle.addEventListener('click', () => {
      signup = !signup;
      go.textContent = signup ? 'Konto erstellen' : 'Anmelden';
      toggle.textContent = signup ? 'Schon ein Konto? Anmelden' : 'Noch kein Konto? Konto erstellen';
      pw.setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
      msg.textContent = ''; info.textContent = '';
    });
    const form = el('form', { onsubmit: async e => {
      e.preventDefault();
      msg.textContent = ''; info.textContent = '';
      if (!email.value.trim() || pw.value.length < 6) { msg.textContent = 'Bitte E-Mail und ein Passwort mit mindestens 6 Zeichen eingeben.'; return; }
      go.disabled = true;
      const cred = { email: email.value.trim(), password: pw.value };
      const res = signup
        ? await sb.auth.signUp({ ...cred, options: { emailRedirectTo: location.href.split('#')[0] } })
        : await sb.auth.signInWithPassword(cred);
      go.disabled = false;
      if (res.error) { msg.textContent = AUTH_ERR[res.error.message] || res.error.message; return; }
      if (signup && !res.data.session) info.textContent = 'Fast fertig: Wir haben dir eine E-Mail geschickt. Öffne den Link darin und melde dich dann hier an.';
    } }, el('label', { class: 'field' }, email), el('label', { class: 'field' }, pw), msg, info, go, toggle);
    $('#app').replaceChildren(el('div', { class: 'login' }, el('h1', {}, '📋 Organizer'), el('p', {}, 'Aufgaben, Kalender, Notizen und Uni an einem Ort.'), form));
  }
  async function logout() {
    await sb.auth.signOut();
  }

  /* ---------- Start ---------- */
  async function boot(user) {
    S.user = user;
    const t = todayS();
    S.calMonth = monthStart(t); S.calSel = t;
    readHash();
    buildShell();
    $('#view').replaceChildren(el('p', { class: 'hint' }, 'Lade Daten …'));
    await loadAll();
    render();
    subscribe();
  }
  function handleSession(session) {
    if (session && session.user) {
      if (!S.user || S.user.id !== session.user.id) boot(session.user);
    } else if (S.user || !$('.login')) {
      showLogin();
    }
  }
  sb.auth.onAuthStateChange((event, session) => { setTimeout(() => handleSession(session), 0); });
  sb.auth.getSession().then(({ data }) => handleSession(data.session));
})();
