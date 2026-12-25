'use strict';
(function () {
  const CFG = window.CONFIG || {};
  if (!CFG.SUPABASE_URL || !CFG.SUPABASE_KEY) {
    document.getElementById('app').textContent = 'config.js ist nicht ausgefüllt.';
    return;
  }
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);

  /* ---------- Zustand ---------- */
  const TABLES = ['modules', 'tasks', 'events', 'notes', 'study_items', 'files', 'flashcards'];
  const BUCKET = 'uni-files';
  const KINDS = {
    termin: { label: 'Termin' },
    vorlesung: { label: 'Vorlesung' },
    abgabe: { label: 'Abgabe' },
    klausur: { label: 'Klausur' }
  };
  const isImportant = e => e.kind === 'klausur' || e.kind === 'abgabe';
  const DEFAULT_CATS = ['Skripte', 'Übungsaufgaben', 'Probeklausuren'];
  const COLORS = ['#6366f1', '#3b82f6', '#06b6d4', '#10b981', '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#8b5cf6'];
  const S = {
    user: null, view: 'heute', channel: null,
    data: Object.fromEntries(TABLES.map(t => [t, []])),
    calMonth: null, calSel: null, calView: (() => { try { return localStorage.getItem('calView') || 'monat'; } catch (e) { return 'monat'; } })(),
    noteSel: null, noteQ: '', noteMod: '',
    taskMod: '', showDone: false,
    studyDone: false, modSel: null, modTab: 'uebersicht'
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

  /* ---------- Symbole (Linien-Icons, nur feste Zeichenketten) ---------- */
  const ICONS = {
    heute: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9v11h5v-6h4v6h5V9"/>',
    kalender: '<rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M8 2.5v4M16 2.5v4M3 10h18"/>',
    aufgaben: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    klausuren: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    module: '<path d="m12 3 9 4.5-9 4.5-9-4.5z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/>',
    notizen: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    lernplan: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/>',
    mehr: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    uni: '<path d="m12 4.5 10 4.5-10 4.5L2 9z"/><path d="M6 11v4.5c0 1.5 2.7 3 6 3s6-1.5 6-3V11M22 9v5.5"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    training: '<path d="M7 6.5v11M17 6.5v11M4 9v6M20 9v6M7 12h10"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    essen: '<path d="M7 3v7.5M4.5 3v4.5a2.5 2.5 0 0 0 5 0V3M7 10.5V21"/><path d="M17 21v-7h-3V8c0-3 1.5-5 3-5z"/>',
    scan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M8 8.5v7M11 8.5v7M13.5 8.5v7M16 8.5v7"/>',
    heart: '<path d="M12 20.5S3.5 15.6 3.5 9.4A4.7 4.7 0 0 1 12 6.7a4.7 4.7 0 0 1 8.5 2.7c0 6.2-8.5 11.1-8.5 11.1z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    left: '<path d="m15 6-6 6 6 6"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20v-3"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
    music: '<circle cx="7" cy="17" r="3"/><circle cx="17" cy="15" r="3"/><path d="M10 17V5l10-2v12"/>',
    archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
    clip: '<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/>'
  };
  function icon(name, size) {
    const t = document.createElement('template');
    const z = size || 20;
    t.innerHTML = '<svg class="svg-ic" width="' + z + '" height="' + z + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
    return t.content.firstChild;
  }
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
  const THEMES = [['auto', 'monitor', 'Automatisch'], ['light', 'sun', 'Hell'], ['dark', 'moon', 'Dunkel']];
  function getTheme() { try { return localStorage.getItem('theme') || 'auto'; } catch (e) { return 'auto'; } }
  function isDark() {
    const t = getTheme();
    return t === 'dark' || (t === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function applyTheme(t) {
    try { if (t === 'auto') localStorage.removeItem('theme'); else localStorage.setItem('theme', t); } catch (e) { /* egal */ }
    if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    const meta = $('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', isDark() ? '#111111' : '#f1f0ec');
    syncSystemBars();
    const b = $('#themeBtn');
    if (b) { const x = THEMES.find(z => z[0] === t); b.replaceChildren(icon(x[1], 18)); b.title = 'Darstellung: ' + x[2]; }
  }
  // Android-App: Statusleiste oben und Navigationsleiste unten in der Farbe des Hintergrunds,
  // Symbole darin hell oder dunkel. Braucht die Plugins EdgeToEdge und StatusBar (ab der neuen APK).
  function syncSystemBars() {
    const Cap = window.Capacitor;
    if (!Cap || !Cap.isNativePlatform || !Cap.isNativePlatform() || !Cap.Plugins) return;
    const has = n => (Cap.PluginHeaders || []).some(x => x.name === n);
    const dark = isDark();
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || (dark ? '#12131a' : '#f3f4f8');
    try {
      if (has('EdgeToEdge')) Cap.Plugins.EdgeToEdge.setBackgroundColor({ color: bg }).catch(() => {});
      if (has('StatusBar')) Cap.Plugins.StatusBar.setStyle({ style: dark ? 'DARK' : 'LIGHT' }).catch(() => {});
    } catch (e) { /* ältere App ohne diese Plugins */ }
  }
  if (window.matchMedia) {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onSys = () => { if (getTheme() === 'auto') applyTheme('auto'); };
    if (mq.addEventListener) mq.addEventListener('change', onSys); else if (mq.addListener) mq.addListener(onSys);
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
      THEMES.map(([id, ic, lb]) => el('button', { class: id === cur ? 'on' : '', onclick: () => { applyTheme(id); render(); } }, icon(ic, 16), ' ' + lb)));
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
  // Für die KI-Eingabe in ai.js
  window.OrganizerApp = { sb, S, el, dbInsert, dbDelete, toast, fail, todayS };
  // Für die Karteikarten in karten.js
  Object.assign(window.OrganizerApp, { dbUpdate, upsertLocal, openModal, moduleOptions, icon, render });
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
      let extra = null;
      if (f.type === 'swatches') {
        inp = el('input', { type: 'hidden' });
        const list = f.options.slice();
        if (f.value && !list.includes(f.value)) list.push(f.value);
        extra = el('div', { class: 'swatches', role: 'radiogroup', 'aria-label': f.label }, list.map(c =>
          el('button', { type: 'button', class: 'swatch' + (c === f.value ? ' on' : ''), style: `--c:${c}`, role: 'radio', 'aria-checked': String(c === f.value), 'aria-label': 'Farbe ' + c,
            onclick: e => {
              inp.value = c;
              extra.querySelectorAll('.swatch').forEach(b => { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
            } })));
      } else if (f.type === 'textarea') inp = el('textarea', { rows: 4 });
      else if (f.type === 'select') inp = el('select', {}, f.options.map(([v, l]) => el('option', { value: v }, l)));
      else inp = el('input', { type: f.type || 'text' });
      if (f.type === 'checkbox') inp.checked = !!f.value; else inp.value = f.value == null ? '' : f.value;
      if (f.placeholder) inp.placeholder = f.placeholder;
      if (f.step) inp.setAttribute('step', f.step);
      if (f.min != null) inp.setAttribute('min', f.min);
      inputs[f.key] = inp;
      const node = f.type === 'checkbox'
        ? el('label', { class: 'check' }, inp, f.label)
        : extra ? el('div', { class: 'field' }, el('span', {}, f.label), extra, inp)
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
        el('div', { class: 'title' }, t.priority === 1 ? el('span', { class: 'prio', title: 'Hohe Priorität' }, '!') : '', t.title),
        el('div', { class: 'meta' },
          t.due_date ? el('span', { class: overdue ? 'overdue' : '' }, icon('kalender', 13), relDay(t.due_date)) : null,
          chip(t.module_id),
          t.notes ? el('span', { title: 'Hat Notizen' }, icon('notizen', 13)) : null)));
  }
  function studyRow(s) {
    return el('div', { class: 'row' + (s.done ? ' done' : '') },
      el('input', { type: 'checkbox', checked: s.done, 'aria-label': 'Erledigt', onchange: e => toggleDone('study_items', s, e.target.checked) }),
      el('div', { class: 'grow', onclick: () => editStudy(s) },
        el('div', { class: 'title' }, s.title),
        el('div', { class: 'meta' },
          s.duration_min ? el('span', {}, icon('clock', 13), s.duration_min + ' Min.') : null,
          chip(s.module_id))),
      window.OrganizerPomodoro ? window.OrganizerPomodoro.playButton(s) : null);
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
        el('div', { class: 'title' }, k ? el('span', { class: 'kind k-' + e.kind }, k.label) : null, e.title),
        el('div', { class: 'meta' },
          multi ? el('span', {}, `${fmtShort(evStart(e))} – ${fmtShort(evEnd(e))}`) : null,
          e.location ? el('span', {}, icon('pin', 13), e.location) : null,
          chip(e.module_id))));
  }

  /* ---------- Bearbeiten-Dialoge ---------- */
  function editTask(t, defaults) {
    openModal({
      title: t ? 'Aufgabe bearbeiten' : 'Neue Aufgabe',
      fields: [
        { key: 'title', label: 'Titel', value: t ? t.title : '', required: true },
        { key: 'notes', label: 'Notizen', type: 'textarea', value: t ? t.notes : '' },
        { key: 'due_date', label: 'Fällig am', type: 'date', value: t ? t.due_date : (defaults && defaults.due_date) || '', pair: true },
        { key: 'priority', label: 'Priorität', type: 'select', value: t ? t.priority : 2, options: [[1, 'Hoch'], [2, 'Normal'], [3, 'Niedrig']] },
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
        { key: 'kind', label: 'Typ', type: 'select', value: e ? (e.kind || 'termin') : (kind || 'termin'), options: Object.entries(KINDS).map(([k, x]) => [k, x.label + (k === 'klausur' ? ' (sehr wichtig)' : k === 'abgabe' ? ' (wichtig)' : '')]) },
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
        { key: 'module_id', label: 'Modul', type: 'select', value: s ? s.module_id : (defaults && defaults.module_id) || '', options: moduleOptions() }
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
        { key: 'color', label: 'Farbe', type: 'swatches', options: COLORS, value: m ? m.color : COLORS[S.data.modules.length % COLORS.length] },
        { key: 'notebooklm_url', label: 'Link zum NotebookLM-Notebook', value: m ? m.notebooklm_url : '', placeholder: 'https://notebooklm.google.com/notebook/…' }
      ],
      onSave: async v => {
        let url = v.notebooklm_url;
        if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
        const row = { name: v.name, color: v.color, notebooklm_url: url || null };
        if (m) await dbUpdate('modules', m.id, row); else await dbInsert('modules', row);
      },
      onDelete: m ? () => dbDelete('modules', m.id) : null,
      deleteConfirm: 'Modul löschen? Aufgaben, Notizen, Karteikarten und Dateien bleiben erhalten, verlieren nur die Zuordnung.'
    });
  }

  function editFile(f) {
    openModal({
      title: 'Datei bearbeiten',
      fields: [
        { key: 'name', label: 'Name', value: f.name, required: true },
        { key: 'category', label: 'Kategorie', type: 'select', value: f.category || 'Sonstiges', options: [...new Set([...moduleCats(mod(f.module_id)), f.category || 'Sonstiges', 'Sonstiges'])].map(c => [c, c]) },
        { key: 'module_id', label: 'Modul', type: 'select', value: f.module_id, options: moduleOptions() }
      ],
      onSave: async v => { await dbUpdate('files', f.id, { name: v.name, category: v.category || 'Sonstiges', module_id: v.module_id || null }); },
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
  function tile(cls, label, ic, kids, extra) {
    return el('section', { class: 'tile ' + (cls || '') },
      el('div', { class: 'tile-head' }, ic ? icon(ic, 15) : null, el('span', {}, label), extra), kids);
  }
  const tileAdd = (label, fn) => el('button', { class: 'tile-add', onclick: fn, title: label, 'aria-label': label }, icon('plus', 16));
  const wdShort = d => parse(d).toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '');
  function weekStrip(t) {
    const ws = weekStart(t);
    return el('div', { class: 'week' }, [0, 1, 2, 3, 4, 5, 6].map(i => {
      const d = addDays(ws, i), ev = eventsOn(d);
      const due = S.data.tasks.some(x => !x.done && x.due_date === d);
      return el('button', {
        class: 'wday' + (d === t ? ' on' : '') + (d < t ? ' past' : ''), 'aria-label': fmtLong(d),
        onclick: () => { S.calSel = d; S.calMonth = monthStart(d); S.calView = 'tag'; location.hash = '#kalender'; }
      }, el('span', {}, wdShort(d)), el('b', {}, parse(d).getDate()),
        el('span', { class: 'dots' }, ev.slice(0, 3).map(e => el('i', { class: isImportant(e) ? 'imp' : '' })), due ? el('i', { class: 'tk' }) : null));
    }));
  }
  function viewHeute() {
    const t = todayS(), tm = addDays(t, 1);
    const tasks = S.data.tasks.filter(x => !x.done && x.due_date && x.due_date <= t).sort(byDue);
    const overdue = tasks.filter(x => x.due_date < t).length;
    const study = S.data.study_items.filter(x => !x.done && x.planned_date && x.planned_date <= t)
      .sort((a, b) => a.planned_date.localeCompare(b.planned_date));
    const evToday = eventsOn(t), evTomorrow = eventsOn(tm);
    const imp = upcomingImportant(t), ex = imp[0];
    const h = new Date().getHours();
    const greet = h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend';
    // Dein Tag: alle Termine und Aufgaben von heute gleich groß untereinander (Termine nach Uhrzeit, dann Aufgaben)
    const now = new Date();
    const isPast = e => !e.all_day && evEnd(e) === t && new Date(e.end_at || e.start_at) < now;
    const dayTile = el('section', { class: 'tile day-tile' },
      el('div', { class: 'tile-head' }, icon('heute', 15), el('span', {}, 'Dein Tag'),
        tileAdd('Neu eintragen', openAddMenu)),
      evToday.length || tasks.length
        ? [evToday.map(e => { const r = eventRow(e); if (isPast(e)) r.classList.add('past'); return r; }), tasks.map(taskRow)]
        : hint(greet + '! Heute steht nichts an.'),
      evTomorrow.length ? [el('div', { class: 'group-title' }, 'Morgen'), evTomorrow.map(eventRow)] : null);
    const examsTile = tile('soon-tile exams-tile', 'Klausuren & Abgaben', 'klausuren',
      imp.length ? imp.slice(0, 5).map(examRow) : hint('Keine Klausuren oder Abgaben geplant.'),
      el('a', { class: 'tile-link', href: '#klausuren' }, 'Alle'));
    // Zwei Zahlen: heute zu erledigen (mit Überfälligem) und insgesamt offen (auch spätere und ohne Frist)
    const openAll = S.data.tasks.filter(x => !x.done).length;
    const openTile = el('a', { class: 'tile stat-tile open-tile', href: '#aufgaben' },
      el('div', { class: 'tile-head' }, el('span', { class: 'sq' }, icon('aufgaben', 15)), el('span', {}, 'Offene Aufgaben')),
      el('div', { class: 'two' },
        el('div', {}, el('div', { class: 'big' }, tasks.length), el('span', {}, 'heute')),
        el('div', {}, el('div', { class: 'big' }, openAll), el('span', {}, 'insgesamt'))),
      overdue ? el('div', { class: 'sub red' }, overdue + ' überfällig') : null);
    // Studio-Design: großer Kopfbereich mit Zusammenfassung des Tages und zwei Zahlen-Kacheln
    const restEv = evToday.filter(e => !isPast(e));
    const next = restEv.find(e => !e.all_day);
    const nEv = restEv.length, nTk = tasks.length;
    const plural = (n, a, b) => n + ' ' + (n === 1 ? a : b);
    // Design „Graphit + Neon-Orange“: graphitfarbene Hauptkarte mit Fortschrittsring
    const doneTk = S.data.tasks.filter(x => x.done && x.due_date === t).length;
    const pastEv = evToday.length - nEv;
    const total = evToday.length + tasks.length + doneTk, doneN = pastEv + doneTk;
    const pct = total ? Math.round(doneN / total * 100) : 100;
    const serif = w => el('em', { class: 'serif' }, w);
    const heroTitle = !total ? ['Heute ist ', serif('frei')]
      : !nEv && !nTk ? ['Alles ', serif('erledigt')]
      : !doneN ? ['Dein Tag ', serif('beginnt')]
      : pct >= 50 ? ['Dein Tag läuft ', serif('richtig'), ' gut'] : ['Dein Tag ist ', serif('in Gang')];
    const restTxt = nEv || nTk
      ? 'Noch ' + [nEv ? plural(nEv, 'Termin', 'Termine') : null, nTk ? plural(nTk, 'Aufgabe', 'Aufgaben') : null].filter(Boolean).join(' und ') + '.'
      : '';
    const hstat = (n, l) => el('div', { class: 'hstat' }, el('b', {}, n), el('span', {}, l));
    const hero = el('section', { class: 'studio-hero' },
      el('div', { class: 'lbl' }, el('span', { class: 'badge' }, 'KW ' + isoWeek(t) + ' · ' + doneN + ' von ' + total + ' erledigt'), el('span', { class: 'date' }, fmtLong(t))),
      el('div', { class: 'hero-main' },
        el('div', { class: 'hero-txt' },
          el('h2', {}, heroTitle),
          el('p', {}, [restTxt, next ? ' Als Nächstes um ' + fmtTime(next.start_at) + ' ' + next.title + (next.location ? ' in ' + next.location : '') + '.' : (restTxt ? '' : greet + '!')].join(''))),
        ringSvg(pct)),
      el('div', { class: 'hstats' }, hstat(nEv, nEv === 1 ? 'Termin' : 'Termine'), hstat(nTk, nTk === 1 ? 'Aufgabe' : 'Aufgaben'), hstat(doneN, 'erledigt')),
      el('div', { class: 'btns' },
        el('button', { class: 'pill-btn', onclick: openAddMenu }, icon('plus', 15), 'Eintragen'),
        el('a', { class: 'pill-btn out', href: '#kalender' }, 'Kalender'),
        el('a', { class: 'pill-btn out', href: '#aufgaben' }, 'To-Do')));
    const exSoon = ex && daysUntil(evStart(ex)) <= 7;
    const examStat = el('a', { class: 'tile stat-tile' + (ex ? ' hot' : ''), href: '#klausuren' },
      el('div', { class: 'tile-head' }, el('span', { class: 'sq' }, icon('klausuren', 15)), el('span', {}, ex ? 'Nächste ' + (KINDS[ex.kind] || {}).label : 'Klausuren'), exSoon ? el('i', { class: 'stat-dot' }) : null),
      ex ? el('div', { class: 'big' }, daysUntil(evStart(ex)), el('small', {}, daysUntil(evStart(ex)) === 1 ? 'Tag' : 'Tage')) : el('div', { class: 'big' }, '–'),
      el('div', { class: 'sub' }, ex ? examName(ex) : 'Nichts geplant'));
    return el('div', {},
      el('div', { class: 'hero-row' }, hero, el('div', { class: 'hero-stats' }, examStat, openTile)),
      el('div', { class: 'bento' },
      el('div', { class: 'bcol' },
        dayTile,
        window.OrganizerGesundheit ? window.OrganizerGesundheit.tile() : null,
        tile('study-tile', 'Lernplan heute', 'lernplan',
          study.length ? study.map(studyRow) : hint('Heute nichts geplant.'),
          tileAdd('Lerneinheit hinzufügen', () => editStudy(null, { planned_date: t }))),
        window.OrganizerEssen ? window.OrganizerEssen.tile() : null),
      el('div', { class: 'bcol' },
        examsTile,
        tile('week-tile', 'Diese Woche', 'kalender', weekStrip(t)),
        window.OrganizerTravel ? window.OrganizerTravel.tile() : null),
      el('div', { class: 'bcol bcol3' },
        window.OrganizerAusfaelle ? window.OrganizerAusfaelle.tile() : null)));
  }
  function ringSvg(p) {
    const r = 40, C = 2 * Math.PI * r, ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('class', 'hero-ring');
    const c = (cls, dash) => { const x = document.createElementNS(ns, 'circle'); x.setAttribute('cx', 50); x.setAttribute('cy', 50); x.setAttribute('r', r); x.setAttribute('class', cls);
      if (dash != null) { x.setAttribute('stroke-dasharray', dash + ' ' + C); x.setAttribute('transform', 'rotate(-90 50 50)'); } return x; };
    svg.append(c('bg'), c('fg', C * Math.max(0, Math.min(100, p)) / 100));
    const tx = document.createElementNS(ns, 'text'); tx.setAttribute('x', 50); tx.setAttribute('y', 50); tx.setAttribute('class', 'num'); tx.textContent = p + '%';
    svg.append(tx);
    return svg;
  }
  function isoWeek(ds) {
    const d = parse(ds); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7);
    const w1 = new Date(d.getFullYear(), 0, 4, 12);
    return 1 + Math.round(((d - w1) / 864e5 - 3 + (w1.getDay() + 6) % 7) / 7);
  }

  /* ---------- Ansicht: Klausuren ---------- */
  function examRow(e) {
    const d = evStart(e), n = daysUntil(d);
    const k = KINDS[e.kind] || KINDS.termin;
    return el('div', { class: 'row exam k-' + e.kind + (n < 0 ? ' past' : '') },
      el('div', { class: 'count' + (n >= 0 && n <= 7 ? ' soon' : '') }, n >= 0 ? el('b', {}, n === 0 ? '!' : n) : '✓', el('span', {}, n === 0 ? 'heute' : n === 1 ? 'Tag' : n > 0 ? 'Tage' : '')),
      el('div', { class: 'grow', onclick: () => editEvent(e) },
        el('div', { class: 'title' }, el('span', { class: 'kind k-' + e.kind }, k.label), examName(e)),
        el('div', { class: 'meta' },
          el('span', {}, fmtShort(d) + (e.all_day ? '' : ', ' + fmtTime(e.start_at) + ' Uhr')),
          e.location ? el('span', {}, icon('pin', 13), e.location) : null,
          sameFach(examName(e), examFach(e)) ? null : chip(e.module_id))));
  }
  // Jede Angabe nur einmal: „Klausur Mathe 1“ beim Modul Mathe 1 wird zu „Mathe 1“ ohne extra Modul-Etikett
  // gleiches Fach, auch wenn ein Name den anderen nur enthält („Fachdidaktik Chemie“ / „Grundlagen der Fachdidaktik Chemie“)
  function sameFach(t, f) { if (!f) return false; t = t.toLowerCase(); f = f.toLowerCase(); return t.includes(f) || f.includes(t); }
  function examFach(e) { const m = mod(e.module_id); return m ? m.name : null; }
  function examName(e) {
    const k = (KINDS[e.kind] || KINDS.termin).label;
    let t = (e.title || '').trim();
    const low = t.toLowerCase(), kl = k.toLowerCase();
    if (low.startsWith(kl)) t = t.slice(k.length).replace(/^[\s:–-]+/, '');
    const f = examFach(e);
    if (!t || (f && t.toLowerCase() === f.toLowerCase())) return f || e.title || k;
    return t;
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
          first.location ? el('span', {}, icon('pin', 13), first.location) : null, chip(first.module_id))) : null,
      card('Anstehend', up.length ? up.map(examRow) : hint('Keine Klausuren oder Abgaben eingetragen. Leg oben eine an, oder wähle bei einem Termin den Typ „Klausur“ oder „Abgabe“.')),
      window.OrganizerKarten ? window.OrganizerKarten.overview() : null,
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
      ['Ohne Frist', open.filter(x => !x.due_date)]
    ];
    const fsel = moduleSelect(S.taskMod, 'Alle Module', e => { S.taskMod = e.target.value; render(); });
    // Neue Aufgaben kommen über den Knopf, die Maske öffnet sich erst dann. Der Filter gilt nur für die Liste.
    const add = el('button', { class: 'btn', onclick: () => editTask(null, { module_id: S.taskMod }) }, icon('plus', 16), 'Hinzufügen');
    const box = el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h2', {}, `Offen (${open.length})`), add),
      el('div', { class: 'filters' },
        el('label', { class: 'check' }, 'Liste filtern:', fsel),
        el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: S.showDone, onchange: e => { S.showDone = e.target.checked; render(); } }), 'Erledigte zeigen')),
      open.length ? null : hint('Keine offenen Aufgaben.'),
      groups.filter(g => g[1].length).map(([name, list, cls]) => [el('div', { class: 'group-title ' + (cls || '') }, name), list.map(taskRow)]),
      S.showDone && done.length ? [el('div', { class: 'group-title' }, 'Erledigt'), done.map(taskRow)] : null);
    return box;
  }

  /* ---------- Ansicht: Kalender ---------- */
  const CAL_VIEWS = [['tag', 'Tag'], ['woche', 'Woche'], ['monat', 'Monat']];
  const holiday = d => window.organizerFeiertag ? window.organizerFeiertag(d) : null; // siehe feiertage.js
  function setCalView(v) {
    S.calView = v;
    S.calMonth = monthStart(S.calSel);
    try { localStorage.setItem('calView', v); } catch (e) { /* egal */ }
    render();
  }
  function monthGrid(t) {
    const m = S.calMonth, first = parse(m);
    const gridStart = addDays(m, -((first.getDay() + 6) % 7));
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = addDays(gridStart, i);
      const ev = eventsOn(d), hol = holiday(d);
      const tk = S.data.tasks.filter(x => !x.done && x.due_date === d);
      const st = S.data.study_items.filter(x => !x.done && x.planned_date === d);
      const items = [
        ...ev.map(e => el('span', { class: 'cal-ev k-' + (e.kind || 'termin'), style: `--c:${(mod(e.module_id) || {}).color || 'var(--acc)'}` },
          (e.all_day ? '' : fmtTime(e.start_at) + ' ') + e.title)),
        ...tk.map(x => el('span', { class: 'cal-ev tk' }, '○ ' + x.title)),
        ...st.map(x => el('span', { class: 'cal-ev st' }, x.title))
      ];
      const more = items.length > 3 ? el('span', { class: 'cal-more' }, '+' + (items.length - 3)) : null;
      cells.push(el('button', {
        class: 'cal-cell' + (d.slice(0, 7) !== m.slice(0, 7) ? ' other' : '') + (d === t ? ' today' : '') + (d === S.calSel ? ' sel' : '') + (ev.some(isImportant) ? ' has-imp' : '') + (hol ? ' hol' : ''),
        'aria-label': fmtLong(d) + (hol ? ', ' + hol : ''), onclick: () => { S.calSel = d; render(); }
      }, el('span', { class: 'num' }, parse(d).getDate()), el('span', { class: 'cal-items' }, hol ? el('span', { class: 'cal-hol', title: hol }, hol) : null, items.slice(0, 3), more)));
    }
    return el('div', { class: 'cal-grid' },
      ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(x => el('div', { class: 'cal-dow' }, x)), cells);
  }
  function allDayItems(d) {
    const ev = eventsOn(d).filter(e => e.all_day || evStart(e) !== evEnd(e));
    const tk = S.data.tasks.filter(x => !x.done && x.due_date === d);
    const st = S.data.study_items.filter(x => !x.done && x.planned_date === d);
    const items = [
      ...ev.map(e => el('button', { class: 'tg-pill k-' + (e.kind || 'termin'), style: `--c:${(mod(e.module_id) || {}).color || 'var(--acc)'}`, onclick: x => { x.stopPropagation(); editEvent(e); } }, e.title)),
      ...tk.map(x => el('button', { class: 'tg-pill tk', onclick: y => { y.stopPropagation(); editTask(x); } }, '○ ' + x.title)),
      ...st.map(x => el('button', { class: 'tg-pill tk', onclick: y => { y.stopPropagation(); editStudy(x); } }, x.title))
    ];
    const hol = holiday(d);
    return [hol ? el('span', { class: 'tg-pill hol', title: hol }, hol) : null, items.slice(0, 3), items.length > 3 ? el('span', { class: 'cal-more' }, '+' + (items.length - 3)) : null];
  }
  function timeGrid(days, t) {
    const HH = 48; // Höhe einer Stunde in Pixeln
    let h0 = 8, h1 = 20;
    const timed = d => eventsOn(d).filter(e => !e.all_day && evStart(e) === evEnd(e));
    days.forEach(d => timed(d).forEach(e => {
      const st = new Date(e.start_at), en = new Date(e.end_at || e.start_at);
      h0 = Math.min(h0, st.getHours());
      h1 = Math.max(h1, en.getHours() + (en.getMinutes() ? 1 : 0), st.getHours() + 1);
    }));
    h1 = Math.min(24, h1);
    const hours = [];
    for (let h = h0; h < h1; h++) hours.push(h);
    const mins = dt => dt.getHours() * 60 + dt.getMinutes();
    const cols = days.map(d => {
      const list = timed(d).map(e => {
        const st = new Date(e.start_at);
        const en = e.end_at ? new Date(e.end_at) : new Date(st.getTime() + 3600000);
        return { e, s: mins(st), en: Math.max(mins(st) + 20, mins(en) || 1440) };
      }).sort((x, y) => x.s - y.s);
      // Überlappende Termine nebeneinander legen
      const lanes = [];
      list.forEach(x => { let i = lanes.findIndex(end => end <= x.s); if (i < 0) { i = lanes.length; lanes.push(0); } lanes[i] = x.en; x.lane = i; });
      const n = Math.max(1, lanes.length);
      const blocks = list.map(({ e, s, en, lane }) => {
        const c = e.kind === 'klausur' ? 'var(--danger)' : e.kind === 'abgabe' ? 'var(--warn)' : (mod(e.module_id) || {}).color || 'var(--acc)';
        return el('button', {
          class: 'tg-ev k-' + (e.kind || 'termin'),
          style: `top:${(s - h0 * 60) * HH / 60}px;height:${Math.max(22, (en - s) * HH / 60 - 2)}px;left:calc(${lane * 100 / n}% + 2px);width:calc(${100 / n}% - 4px);--c:${c}`,
          onclick: x => { x.stopPropagation(); editEvent(e); }
        }, el('b', {}, e.title), el('span', {}, fmtTime(e.start_at) + (e.end_at ? '–' + fmtTime(e.end_at) : '') + (e.location ? ' · ' + e.location : '')));
      });
      let now = null;
      if (d === t) {
        const m = mins(new Date());
        if (m >= h0 * 60 && m <= h1 * 60) now = el('div', { class: 'tg-now', style: `top:${(m - h0 * 60) * HH / 60}px` });
      }
      return el('div', { class: 'tg-col' + (holiday(d) ? ' hol' : '') + (d === t ? ' today' : '') + (d === S.calSel && days.length > 1 ? ' sel' : ''), style: `height:${hours.length * HH}px;--hh:${HH}px`, onclick: () => { S.calSel = d; render(); } }, blocks, now);
    });
    const one = days.length === 1;
    return el('div', { class: 'tg' + (one ? ' one' : ''), style: `--n:${days.length}` },
      el('div', { class: 'tg-row tg-head' }, el('div'), days.map(d => el('button', {
        class: 'tg-day' + (holiday(d) ? ' hol' : '') + (d === t ? ' today' : ''), title: one ? '' : 'Tagesansicht',
        onclick: () => { S.calSel = d; if (!one) setCalView('tag'); }
      }, el('span', {}, one ? parse(d).toLocaleDateString('de-DE', { weekday: 'long' }) : wdShort(d)), el('b', {}, parse(d).getDate())))),
      el('div', { class: 'tg-row tg-all' }, el('div', { class: 'tg-lbl' }, 'ganzt.'), days.map(d => el('div', { class: 'tg-allc' }, allDayItems(d)))),
      el('div', { class: 'tg-row tg-body' },
        el('div', { class: 'tg-hours' }, hours.map(h => el('div', { class: 'tg-h', style: `height:${HH}px` }, pad(h) + ':00'))), cols));
  }
  function mount(node, ...kids) {
    kids.flat(Infinity).forEach(k => { if (k != null && k !== false) node.append(k instanceof Node ? k : String(k)); });
    return node;
  }
  function viewKalender() {
    const t = todayS(), v = S.calView, sel = S.calSel;
    let title, shift, body;
    if (v === 'woche') {
      const ws = weekStart(sel), we = addDays(ws, 6);
      const a = parse(ws), b = parse(we);
      title = a.getMonth() === b.getMonth()
        ? `${a.getDate()}. – ${b.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}`
        : `${a.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })} – ${b.toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' })}`;
      shift = n => { S.calSel = addDays(sel, 7 * n); S.calMonth = monthStart(S.calSel); render(); };
      body = timeGrid([0, 1, 2, 3, 4, 5, 6].map(i => addDays(ws, i)), t);
    } else if (v === 'tag') {
      title = parse(sel).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      shift = n => { S.calSel = addDays(sel, n); S.calMonth = monthStart(S.calSel); render(); };
      body = timeGrid([sel], t);
    } else {
      title = parse(S.calMonth).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
      shift = n => {
        const d = parse(S.calMonth); d.setMonth(d.getMonth() + n, 1);
        S.calMonth = ymd(d);
        S.calSel = monthStart(t) === S.calMonth ? t : S.calMonth;
        render();
      };
      body = monthGrid(t);
    }
    const unit = v === 'woche' ? 'Woche' : v === 'tag' ? 'Tag' : 'Monat';
    // Wischen: nach links = weiter, nach rechts = zurück (mit kurzer Schiebe-Animation)
    const go = n => { S.calAnim = n > 0 ? 'cal-in-r' : 'cal-in-l'; shift(n); };
    const anim = S.calAnim; S.calAnim = null;
    const card = el('section', { class: 'card cal-card' + (anim ? ' ' + anim : '') });
    let sx = null, sy = 0;
    card.addEventListener('touchstart', e => { if (e.touches.length !== 1) { sx = null; return; } sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    card.addEventListener('touchend', e => {
      if (sx === null) return;
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
    }, { passive: true });
    const evs = eventsOn(sel);
    const tks = S.data.tasks.filter(x => x.due_date === sel).sort(byDue);
    const sts = S.data.study_items.filter(x => x.planned_date === sel);
    const empty = !evs.length && !tks.length && !sts.length;
    return el('div', { class: 'cal-layout with-side' },
      mount(card,
        el('div', { class: 'cal-head' },
          el('button', { class: 'ghost nav-btn', 'aria-label': (v === 'woche' ? 'Vorige ' : 'Voriger ') + unit, onclick: () => go(-1) }, icon('left', 16)),
          el('button', { class: 'ghost nav-btn', 'aria-label': (v === 'woche' ? 'Nächste ' : 'Nächster ') + unit, onclick: () => go(1) }, icon('right', 16)),
          el('button', { class: 'ghost', onclick: () => { S.calMonth = monthStart(t); S.calSel = t; render(); } }, 'Heute'),
          el('h2', {}, title),
          el('div', { class: 'cal-seg', role: 'group', 'aria-label': 'Ansicht' },
            CAL_VIEWS.map(([id, lb]) => el('button', { class: id === v ? 'on' : '', onclick: () => setCalView(id) }, lb)))),
        body),
      el('section', { class: 'card' },
        el('div', { class: 'card-head' }, el('h2', {}, fmtLong(sel))),
        holiday(sel) ? el('div', { class: 'hol-note' }, 'Feiertag: ' + holiday(sel)) : null,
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
    const all = S.data.study_items;
    const st = studyStats(all);
    const mods = S.data.modules.slice().sort((a, b) => a.name.localeCompare(b.name))
      .map(m => ({ m, st: studyStats(all.filter(x => x.module_id === m.id)) })).filter(x => x.st.total);
    const none = studyStats(all.filter(x => !x.module_id));
    return el('div', {},
      window.OrganizerPomodoro ? window.OrganizerPomodoro.card() : null,
      card('Gesamtübersicht', [
        el('div', { class: 'big-stats' },
          el('div', {}, el('b', {}, fmtH(st.open)), el('span', {}, 'noch zu lernen')),
          el('div', {}, el('b', {}, fmtH(st.done)), el('span', {}, 'schon gelernt')),
          el('div', {}, el('b', {}, st.pct + ' %'), el('span', {}, 'geschafft'))),
        bar(st.pct)
      ]),
      mods.length || none.total ? card('Pro Modul', [
        mods.map(({ m, st: s }) => el('a', { class: 'lp-mod', href: modHref(m, 'lernplan'), style: `--c:${m.color || '#6366f1'}` },
          el('div', { class: 'lp-top' }, el('span', { class: 'chip' }, el('i'), m.name), el('span', { class: 'spacer' }),
            el('span', { class: 'lp-h' }, `noch ${fmtH(s.open)}`), el('span', { class: 'meta' }, ` von ${fmtH(s.total)}`)),
          bar(s.pct, m.color))),
        none.total ? el('div', { class: 'lp-mod' }, el('div', { class: 'lp-top' }, el('span', {}, 'Ohne Modul'), el('span', { class: 'spacer' }),
          el('span', { class: 'lp-h' }, `noch ${fmtH(none.open)}`)), bar(none.pct)) : null
      ]) : null,
      lernplanListe());
  }
  function lernplanListe() {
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

  /* ---------- Unterlagen (Dateien) ---------- */
  function fileIcon(mime, name) {
    const x = (mime || '') + ' ' + (name || '').toLowerCase();
    if (/pdf/.test(x)) return icon('file', 20);
    if (/image/.test(x)) return icon('image', 20);
    if (/video/.test(x)) return icon('film', 20);
    if (/audio/.test(x)) return icon('music', 20);
    if (/zip|rar|7z/.test(x)) return icon('archive', 20);
    if (/word|\.docx?|presentation|\.pptx?|sheet|\.xlsx?|csv|text/.test(x)) return icon('file', 20);
    return icon('clip', 20);
  }
  async function uploadFiles(files, moduleId, category) {
    let ok = 0;
    for (const f of files) {
      toast(`Lade „${f.name}“ hoch …`, '', 0);
      const path = `${S.user.id}/${crypto.randomUUID()}-${f.name.replace(/[^\w.\-]+/g, '_')}`;
      const up = await sb.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined });
      if (up.error) { fail(up.error); continue; }
      const row = await dbInsert('files', { name: f.name, storage_path: path, size_bytes: f.size, mime_type: f.type || null, module_id: moduleId || null, category: category || 'Sonstiges' });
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
  /* ---------- Ansicht: Module ---------- */
  const modHref = (m, tab) => '#module/' + m.id + (tab ? '/' + tab : '');
  function fmtH(min) {
    const h = Math.round((min || 0) / 6) / 10;
    return String(h).replace('.', ',') + ' Std.';
  }
  function studyStats(list) {
    const open = list.filter(x => !x.done).reduce((a, x) => a + (x.duration_min || 0), 0);
    const done = list.filter(x => x.done).reduce((a, x) => a + (x.duration_min || 0), 0);
    return { open, done, total: open + done, pct: open + done ? Math.round(done / (open + done) * 100) : 0 };
  }
  function bar(pct, color) {
    return el('div', { class: 'progress' }, el('div', { style: `width:${pct}%` + (color ? `;background:${color}` : '') }));
  }
  function moduleCats(m) {
    const base = m && m.file_categories && m.file_categories.length ? m.file_categories.slice() : DEFAULT_CATS.slice();
    S.data.files.filter(f => m && f.module_id === m.id).forEach(f => { const c = f.category || 'Sonstiges'; if (!base.includes(c)) base.push(c); });
    return base;
  }
  function viewModule() {
    const m = S.modSel && mod(S.modSel);
    if (m) return viewModulDetail(m);
    const t = todayS();
    const mods = S.data.modules.slice().sort((a, b) => a.name.localeCompare(b.name));
    return el('div', {},
      el('p', { style: 'margin-top:-6px' }, el('button', { class: 'btn', onclick: () => editModule(null) }, '+ Neues Modul')),
      mods.length ? el('div', { class: 'mod-grid' }, mods.map(m => {
        const open = S.data.tasks.filter(x => x.module_id === m.id && !x.done).length;
        const exam = S.data.events.filter(e => e.module_id === m.id && isImportant(e) && evStart(e) >= t)
          .sort((a, b) => new Date(a.start_at) - new Date(b.start_at))[0];
        const docs = S.data.files.filter(f => f.module_id === m.id).length;
        const st = studyStats(S.data.study_items.filter(x => x.module_id === m.id));
        return el('section', { class: 'card mod-card', style: `--c:${m.color || '#6366f1'}` },
          el('a', { class: 'mod-link', href: modHref(m) },
            el('div', { class: 'mod-top' }, el('h3', {}, m.name), el('span', { class: 'mod-open' }, 'Öffnen ›')),
            exam ? el('div', { class: 'mod-exam k-' + exam.kind + (daysUntil(evStart(exam)) <= 7 ? ' soon' : '') },
              (KINDS[exam.kind] || {}).label + ' ' + countdown(evStart(exam)) + ' · ' + fmtShort(evStart(exam))) : null,
            el('div', { class: 'mod-facts' },
              el('span', {}, icon('aufgaben', 14), open + ' offen'),
              el('span', {}, icon('folder', 14), docs + ' Unterlagen'),
              el('span', {}, icon('lernplan', 14), (st.total ? 'noch ' + fmtH(st.open) : 'kein Lernplan'))),
            st.total ? bar(st.pct, m.color) : null),
          el('div', { class: 'mod-actions' },
            m.notebooklm_url ? el('a', { class: 'btn', href: m.notebooklm_url, target: '_blank', rel: 'noopener' }, icon('book', 16), ' NotebookLM')
              : el('button', { class: 'btn sec', onclick: () => editModule(m) }, icon('book', 16), ' NotebookLM-Link hinzufügen'),
            el('a', { class: 'ghost', href: modHref(m, 'unterlagen') }, 'Unterlagen')));
      })) : hint('Lege dein erstes Modul an, zum Beispiel ein Uni-Fach. Dann hat jedes Fach seine eigene Seite mit Übersicht, Unterlagen, Lernplan und Notizen.'));
  }
  function viewModulDetail(m) {
    const tab = ['uebersicht', 'unterlagen', 'karten', 'lernplan', 'notizen'].includes(S.modTab) ? S.modTab : 'uebersicht';
    const docs = S.data.files.filter(f => f.module_id === m.id).length;
    const notes = S.data.notes.filter(n => n.module_id === m.id).length;
    const tabs = [['uebersicht', 'Übersicht'], ['unterlagen', `Unterlagen (${docs})`], ...(window.OrganizerKarten ? [['karten', `Karten (${window.OrganizerKarten.count(m.id)})`]] : []), ['lernplan', 'Lernplan'], ['notizen', `Notizen (${notes})`]];
    const body = tab === 'unterlagen' ? modUnterlagen(m) : tab === 'karten' && window.OrganizerKarten ? window.OrganizerKarten.moduleTab(m) : tab === 'lernplan' ? modLernplan(m) : tab === 'notizen' ? modNotizen(m) : modUebersicht(m);
    return el('div', { class: 'mod-detail', style: `--c:${m.color || '#6366f1'}` },
      el('a', { class: 'back-link', href: '#module' }, '‹ Alle Module'),
      el('div', { class: 'mod-head' },
        el('i', { class: 'mod-dot' }), el('h2', {}, m.name), el('span', { class: 'spacer' }),
        m.notebooklm_url ? el('a', { class: 'btn', href: m.notebooklm_url, target: '_blank', rel: 'noopener' }, icon('book', 16), ' NotebookLM') : null,
        el('button', { class: 'ghost', onclick: () => editModule(m) }, icon('edit', 16), ' Bearbeiten')),
      el('nav', { class: 'tabs' }, tabs.map(([id, lb]) => el('a', { class: 'tab' + (id === tab ? ' on' : ''), href: modHref(m, id) }, lb))),
      body);
  }
  function modUebersicht(m) {
    const t = todayS();
    const exams = S.data.events.filter(e => e.module_id === m.id && isImportant(e) && evStart(e) >= t)
      .sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
    const evs = S.data.events.filter(e => e.module_id === m.id && !isImportant(e) && evEnd(e) >= t)
      .sort((a, b) => new Date(a.start_at) - new Date(b.start_at)).slice(0, 5);
    const tasks = S.data.tasks.filter(x => x.module_id === m.id && !x.done).sort(byDue);
    const st = studyStats(S.data.study_items.filter(x => x.module_id === m.id));
    return el('div', {},
      card('Klausuren und Abgaben', exams.length ? exams.map(examRow) : hint('Nichts eingetragen.'),
        el('button', { class: 'btn small sec', onclick: () => editEventFor(m, 'klausur') }, '+ Klausur')),
      card('Steht an', tasks.length ? tasks.map(taskRow) : hint('Keine offenen Aufgaben.'),
        el('button', { class: 'btn small sec', onclick: () => editTask(null, { module_id: m.id }) }, '+ Aufgabe')),
      evs.length ? card('Nächste Termine', evs.map(eventRow)) : null,
      card('Lernstand', st.total ? [el('div', { class: 'meta' }, `${fmtH(st.done)} gelernt · noch ${fmtH(st.open)} offen`), bar(st.pct, m.color)] : hint('Noch kein Lernplan für dieses Modul.'),
        el('a', { class: 'btn small sec', href: modHref(m, 'lernplan') }, 'Lernplan')));
  }
  function editEventFor(m, kind) {
    editEvent(null, todayS(), kind);
    setTimeout(() => { const s = document.querySelectorAll('.modal select'); const ms = s[s.length - 1]; if (ms) ms.value = m.id; }, 0);
  }
  function modUnterlagen(m) {
    const cats = moduleCats(m);
    const own = m.file_categories && m.file_categories.length ? m.file_categories : DEFAULT_CATS;
    const saveCats = list => dbUpdate('modules', m.id, { file_categories: list });
    const secs = cats.map(cat => {
      const files = S.data.files.filter(f => f.module_id === m.id && (f.category || 'Sonstiges') === cat)
        .sort((a, b) => a.name.localeCompare(b.name, 'de'));
      const input = el('input', { type: 'file', multiple: true, class: 'hidden', onchange: e => { uploadFiles([...e.target.files], m.id, cat); e.target.value = ''; } });
      const sec = el('section', { class: 'card doc-sec' },
        el('div', { class: 'card-head' },
          el('h2', {}, icon('folder', 17), ' ' + cat, el('span', { class: 'cnt' }, ' ' + files.length)),
          el('button', { class: 'btn small', onclick: () => input.click() }, icon('upload', 15), ' Hochladen'), input,
          !files.length && own.includes(cat) ? el('button', { class: 'ghost small', title: 'Kategorie entfernen', 'aria-label': 'Kategorie entfernen', onclick: () => {
            if (confirm(`Kategorie „${cat}“ entfernen?`)) saveCats(own.filter(c => c !== cat));
          } }, icon('x', 15)) : null),
        files.length ? files.map(f => el('div', { class: 'row' },
          el('div', { class: 'file-ic' }, fileIcon(f.mime_type, f.name)),
          el('div', { class: 'grow', onclick: () => openFile(f) },
            el('div', { class: 'title' }, f.name),
            el('div', { class: 'meta' }, el('span', {}, fmtSize(f.size_bytes)), f.created_at ? el('span', {}, new Date(f.created_at).toLocaleDateString('de-DE')) : null)),
          el('button', { class: 'ghost', 'aria-label': 'Bearbeiten', onclick: () => editFile(f) }, '⋯')))
          : el('p', { class: 'hint drop-hint' }, 'Noch leer. Hochladen oder Dateien hierher ziehen.'));
      sec.addEventListener('dragover', e => { e.preventDefault(); sec.classList.add('drag'); });
      sec.addEventListener('dragleave', () => sec.classList.remove('drag'));
      sec.addEventListener('drop', e => {
        e.preventDefault(); sec.classList.remove('drag');
        if (e.dataTransfer && e.dataTransfer.files.length) uploadFiles([...e.dataTransfer.files], m.id, cat);
      });
      return sec;
    });
    return el('div', {}, secs,
      el('button', { class: 'btn sec', onclick: () => openModal({
        title: 'Neue Kategorie', saveLabel: 'Anlegen',
        fields: [{ key: 'name', label: 'Name', required: true, placeholder: 'z. B. Probeklausuren, Altklausuren, Folien' }],
        onSave: async v => {
          if (cats.some(c => c.toLowerCase() === v.name.toLowerCase())) return 'Diese Kategorie gibt es schon.';
          await saveCats([...own, v.name]);
        }
      }) }, '+ Kategorie'));
  }
  function modLernplan(m) {
    const items = S.data.study_items.filter(x => x.module_id === m.id)
      .sort((a, b) => (a.planned_date || '9999').localeCompare(b.planned_date || '9999'));
    const st = studyStats(items);
    const open = items.filter(x => !x.done), done = items.filter(x => x.done);
    return el('div', {},
      window.OrganizerPomodoro ? window.OrganizerPomodoro.card(m.id) : null,
      card('Lernstand', [
        el('div', { class: 'big-stats' },
          el('div', {}, el('b', {}, fmtH(st.open)), el('span', {}, 'noch zu lernen')),
          el('div', {}, el('b', {}, fmtH(st.done)), el('span', {}, 'schon gelernt')),
          el('div', {}, el('b', {}, st.pct + ' %'), el('span', {}, 'geschafft'))),
        bar(st.pct, m.color)
      ], el('button', { class: 'btn small', onclick: () => editStudy(null, { module_id: m.id }) }, '+ Einheit')),
      card('Geplant', open.length ? open.map(studyRow) : hint('Keine offenen Lerneinheiten. Leg oben eine an.')),
      done.length ? el('details', { class: 'card' }, el('summary', {}, `Erledigt (${done.length})`), done.map(studyRow)) : null);
  }
  function modNotizen(m) {
    const list = S.data.notes.filter(n => n.module_id === m.id)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    return card('Notizen', [
      list.length ? list.map(n => el('a', { class: 'note-item', href: '#notizen', onclick: () => { S.noteSel = n.id; S.noteMod = m.id; } },
        el('span', { class: 'nt' }, n.title || 'Ohne Titel'), el('span', { class: 'ns' }, noteSnippet(n)))) : hint('Noch keine Notizen zu diesem Modul.')
    ], el('button', { class: 'btn small sec', onclick: async () => { S.noteMod = m.id; location.hash = '#notizen'; await newNote(); } }, '+ Notiz'));
  }

  /* ---------- Ansicht: Mehr ---------- */
  function viewMehr() {
    return el('div', {},
      card('Darstellung', themeSwitch()),
      card('Konto', [el('p', { class: 'hint', style: 'padding-top:0' }, 'Angemeldet als ' + (S.user.email || '')),
        el('button', { class: 'btn danger', onclick: logout }, 'Abmelden')]));
  }

  /* ---------- Rahmen, Navigation ---------- */
  const VIEWS = [
    { id: 'heute', label: 'Heute', icon: 'heute', fn: viewHeute, main: true },
    { id: 'kalender', label: 'Kalender', icon: 'kalender', fn: viewKalender, main: true },
    { id: 'aufgaben', label: 'To-Do', icon: 'aufgaben', fn: viewAufgaben, main: true },
    { id: 'module', label: 'Module', icon: 'module', fn: viewModule, main: true },
    // Kalorientracker aus essen.js: am PC in der Leiste, am Handy im Reiter „Fitness“ und als Kachel auf Heute
    ...(window.OrganizerEssen ? [{ id: 'essen', label: 'Essen', icon: 'essen', fn: window.OrganizerEssen.view, desk: true }] : []),
    // Trainingsbereich aus training.js, am Handy im Reiter „Fitness“
    ...(window.OrganizerTraining ? [{ id: 'training', label: 'Training', icon: 'training', fn: window.OrganizerTraining.view, desk: true }] : []),
    { id: 'klausuren', label: 'Klausuren', icon: 'klausuren', fn: viewKlausuren },
    { id: 'notizen', label: 'Notizen', icon: 'notizen', fn: viewNotizen, hidden: true },
    { id: 'lernplan', label: 'Lernplan', icon: 'lernplan', fn: viewLernplan },
    { id: 'mehr', label: 'Mehr', icon: 'mehr', fn: viewMehr }
  ];
  // Handy-Leiste: Heute, Kalender, Uni, Fitness. Uni und Fitness bündeln mehrere Ansichten, umgeschaltet wird oben auf der Seite.
  // To-Do ist am Handy über Heute erreichbar. Am PC stehen alle Ansichten einzeln in der Seitenleiste.
  const GROUPS = [
    { id: 'uni', label: 'Uni', icon: 'uni', views: ['lernplan', 'module', 'klausuren'], also: ['notizen'] },
    { id: 'fitness', label: 'Fitness', icon: 'training', views: ['training', 'essen'], also: [] }
  ].map(g => ({ ...g, views: g.views.filter(id => VIEWS.some(v => v.id === id)) })).filter(g => g.views.length);
  const groupOf = id => GROUPS.find(g => g.views.includes(id) || g.also.includes(id));
  function groupItem(g) {
    return el('a', { class: 'nav-item only-mobile', href: '#' + g.views[0], 'data-g': g.id },
      el('span', { class: 'ic' }, icon(g.icon, 21)), el('span', { class: 'lb' }, g.label));
  }
  function groupTabs(g, id) {
    return el('nav', { class: 'grp-tabs only-mobile', 'aria-label': g.label }, g.views.map(x =>
      el('a', { class: x === id ? 'on' : '', href: '#' + x, 'aria-current': x === id ? 'page' : null }, VIEWS.find(v => v.id === x).label)));
  }
  function readHash() {
    const [h, sub, tab] = location.hash.slice(1).split('/');
    if (h === 'dateien') { S.view = 'module'; S.modSel = null; return; }
    S.view = VIEWS.some(v => v.id === h) ? h : 'heute';
    if (S.view === 'module') { S.modSel = sub || null; S.modTab = tab || 'uebersicht'; }
  }
  function navItem(v) {
    // Am Handy stehen nur Heute und Kalender einzeln in der Leiste, dazu die GROUPS. „Mehr“ steckt oben als kleines Symbol.
    return el('a', { class: 'nav-item' + (['heute', 'kalender'].includes(v.id) ? '' : ' only-desk'), href: '#' + v.id, 'data-v': v.id },
      el('span', { class: 'ic' }, icon(v.icon, 21)), el('span', { class: 'lb' }, v.label));
  }
  function openAddMenu() {
    const t = todayS();
    const pick = fn => () => { bg.remove(); fn(); };
    const bg = el('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) bg.remove(); } },
      el('div', { class: 'modal add-menu', role: 'dialog', 'aria-modal': 'true' },
        el('h2', {}, 'Was möchtest du eintragen?'),
        window.OrganizerAI ? el('button', { class: 'add-opt ai-opt', onclick: pick(() => window.OrganizerAI.open()) }, icon('sparkle', 20), 'Mit KI eintragen (sprechen oder tippen)') : null,
        el('button', { class: 'add-opt', onclick: pick(() => editTask(null, { due_date: '' })) }, icon('aufgaben', 20), 'Aufgabe'),
        el('button', { class: 'add-opt', onclick: pick(() => editEvent(null, S.view === 'kalender' ? S.calSel : t)) }, icon('kalender', 20), 'Termin'),
        el('button', { class: 'add-opt', onclick: pick(() => editEvent(null, t, 'klausur')) }, icon('klausuren', 20), 'Klausur oder Abgabe'),
        el('button', { class: 'add-opt', onclick: pick(async () => { location.hash = '#notizen'; await newNote(); }) }, icon('notizen', 20), 'Notiz'),
        el('button', { class: 'ghost', style: 'width:100%;margin-top:6px', onclick: () => bg.remove() }, 'Abbrechen')));
    document.body.append(bg);
  }
  function buildShell() {
    $('#app').replaceChildren(el('div', { class: 'shell' },
      el('nav', { class: 'side', 'aria-label': 'Hauptmenü' },
        el('div', { class: 'brand' }, el('img', { src: 'icon.svg', alt: 'Organizer', width: 40, height: 40 })),
        VIEWS.filter(v => v.main || v.desk).map(navItem),
        el('div', { class: 'nav-sep only-desk' }, 'Uni'),
        VIEWS.filter(v => !v.main && !v.desk && !v.hidden && v.id !== 'mehr').map(navItem),
        GROUPS.map(groupItem),
        el('div', { class: 'side-foot only-desk' },
          el('button', { class: 'side-btn', onclick: logout, title: 'Abmelden', 'aria-label': 'Abmelden' }, icon('logout', 20)))),
      el('main', {},
        el('header', { class: 'top' },
          el('h1', { id: 'title' }), el('span', { id: 'subtitle', class: 'subtitle' }), el('span', { class: 'spacer' }),
          el('span', { id: 'sync', class: 'sync', title: 'Nicht live verbunden' }),
          el('button', { id: 'themeBtn', class: 'ghost icon-btn', onclick: cycleTheme, 'aria-label': 'Hell oder dunkel' }),
          el('a', { class: 'ghost icon-btn more-btn only-mobile', href: '#mehr', 'aria-label': 'Mehr', title: 'Mehr' }, icon('mehr', 18))),
        el('div', { id: 'view' })),
      (window.OrganizerAI
        ? el('button', { class: 'fab ai-fab', onclick: e => window.OrganizerAI.fabClick(e), 'aria-label': 'Mit KI eintragen: antippen und sprechen', title: 'Mit KI eintragen: antippen und sprechen' }, window.OrganizerAI.fabIcon())
        : el('button', { class: 'fab', onclick: openAddMenu, 'aria-label': 'Neu eintragen', title: 'Neu eintragen' }))));
    applyTheme(getTheme());
  }
  function render() {
    if (!S.user || !$('#view')) return;
    if (window.organizerWidgetSync) window.organizerWidgetSync(S.data); // Android-Widget, siehe widget-sync.js
    const v = VIEWS.find(x => x.id === S.view) || VIEWS[0];
    const g = groupOf(v.id);
    document.querySelectorAll('.nav-item[data-v]').forEach(a => a.classList.toggle('active', a.dataset.v === v.id || (v.id === 'notizen' && a.dataset.v === 'module')));
    document.querySelectorAll('.nav-item[data-g]').forEach(a => {
      const on = !!g && a.dataset.g === g.id;
      a.classList.toggle('active', on);
      if (on && g.views.includes(v.id)) a.setAttribute('href', '#' + v.id); // merkt sich die zuletzt offene Ansicht
    });
    const mb = $('.more-btn'); if (mb) mb.classList.toggle('on', v.id === 'mehr');
    const md = v.id === 'module' && S.modSel && mod(S.modSel);
    $('#title').textContent = md ? 'Modul' : v.label;
    $('#subtitle').textContent = '';
    document.title = v.label + ' · Organizer';
    // In einem geöffneten Modul keine zweite Reiter-Zeile, dort führt „Alle Module“ zurück
    $('#view').replaceChildren(...(g && !md ? [groupTabs(g, v.id)] : []), v.fn());
  }
  // Zurück-Taste in der Android-App (Aufruf aus MainActivity.java): Oberstes Fenster schließen oder in „Training“ eine Ebene zurück.
  // Bei false geht die App selbst zur vorigen Seite, ohne vorige Seite in den Hintergrund.
  window.organizerBack = () => {
    const top = [...document.querySelectorAll('.modal-bg, .kk-learn')].pop();
    if (top) {
      ['mousedown', 'click'].forEach(t => { if (top.isConnected) top.dispatchEvent(new MouseEvent(t)); });
      const stop = /^(Abbrechen|Schließen|Verwerfen|Beenden)$/;
      const btn = top.isConnected && [...top.querySelectorAll('button')].find(b => stop.test(b.getAttribute('aria-label') || b.textContent.trim()));
      if (btn) btn.click();
      top.remove();
      return true;
    }
    return S.view === 'training' && !!window.OrganizerTraining && window.OrganizerTraining.back();
  };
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
    $('#app').replaceChildren(el('div', { class: 'login' }, el('h1', { class: 'login-brand' }, el('img', { src: 'icon.svg', alt: '', width: 44, height: 44 }), 'Organizer'), el('p', {}, 'Aufgaben, Kalender, Notizen und Uni an einem Ort.'), form));
  }
  async function logout() {
    if (window.organizerWidgetClear) window.organizerWidgetClear();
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
