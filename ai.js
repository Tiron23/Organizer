'use strict';
/* KI-Eingabe
   Der lila Knopf unten rechts ist ein Sprachknopf: antippen, sprechen (Pausen sind erlaubt),
   nochmal antippen. Dann macht die Supabase-Funktion "ai-parse" daraus Aufgaben, Termine,
   Lerneinheiten und Gegessenes (sucht essen.js in den Lebensmittel-Datenbanken). Ein Fenster zeigt die Vorschläge, Tim kann sie ändern oder entfernen,
   gespeichert wird erst nach „Eintragen“.
   Ohne Spracherkennung (z. B. Firefox) öffnet der Knopf ein Fenster zum Tippen. */
(function () {
  const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const ICON = { task: '✅', event: '📅', study: '📚' };
  const KIND_ICON = { termin: '📅', vorlesung: '🎓', abgabe: '📤', klausur: '📝' };
  const KIND_LABEL = { termin: 'Termin', vorlesung: 'Vorlesung', abgabe: 'Abgabe', klausur: 'Klausur' };
  const TABLE = { task: 'tasks', event: 'events', study: 'study_items' };
  const pad = n => String(n).padStart(2, '0');
  const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const isTime = s => typeof s === 'string' && /^\d{1,2}:\d{2}$/.test(s);
  const touch = () => !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  const App = () => window.OrganizerApp;

  /* ---------- Vorschlag -> Datenbank-Zeile ---------- */
  function toRow(it, today) {
    const title = String(it.title || '').trim().slice(0, 200) || 'Ohne Titel';
    const module_id = it.module_id || null;
    if (it.type === 'task') {
      return { title, module_id, notes: it.notes || null, due_date: isDate(it.date) ? it.date : null, priority: [1, 2, 3].includes(it.priority) ? it.priority : 2 };
    }
    if (it.type === 'study') {
      return { title, module_id, planned_date: isDate(it.date) ? it.date : today, duration_min: Number.isInteger(it.duration_min) && it.duration_min > 0 ? it.duration_min : null };
    }
    const date = isDate(it.date) ? it.date : today;
    const toD = isDate(it.end_date) ? it.end_date : date;
    const allDay = !!it.all_day || !isTime(it.start_time);
    let start, end;
    if (allDay) { start = new Date(`${date}T00:00`); end = new Date(`${toD}T23:59`); }
    else {
      start = new Date(`${date}T${it.start_time.padStart(5, '0')}`);
      end = isTime(it.end_time) ? new Date(`${toD}T${it.end_time.padStart(5, '0')}`) : null;
      if (end && end < start) end = null;
    }
    return { title, module_id, kind: KIND_ICON[it.kind] ? it.kind : 'termin', start_at: start.toISOString(), end_at: end ? end.toISOString() : null, all_day: allDay, location: it.location || null };
  }
  // Wann (und wo) – ohne die Art, die steht im Auswahlfeld daneben
  function describe(it) {
    const d = s => new Date(s + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
    if (it.type === 'task') return isDate(it.date) ? 'bis ' + d(it.date) : 'ohne Datum';
    if (it.type === 'study') return (isDate(it.date) ? d(it.date) : 'heute') + (it.duration_min ? ', ' + it.duration_min + ' min' : '');
    const allDay = !!it.all_day || !isTime(it.start_time);
    return (isDate(it.date) ? d(it.date) : 'heute') + (isDate(it.end_date) && it.end_date !== it.date ? ' bis ' + d(it.end_date) : '') +
      (allDay ? ', ganztägig' : ', ' + it.start_time + (isTime(it.end_time) ? '–' + it.end_time : '') + ' Uhr') + (it.location ? ', ' + it.location : '');
  }
  // Wohin ein Eintrag kommt (Bereich in der App); Klausuren und Abgaben stehen zusätzlich im Kalender
  const DEST = [
    ['event:termin', '📅 Kalender · Termin'],
    ['event:vorlesung', '🎓 Kalender · Vorlesung'],
    ['event:klausur', '📝 Klausuren · Klausur'],
    ['event:abgabe', '📤 Klausuren · Abgabe'],
    ['task', '✅ To-Do · Aufgabe'],
    ['study', '📚 Lernplan · Lerneinheit']
  ];
  const destOf = it => it.type === 'event' ? 'event:' + (KIND_ICON[it.kind] ? it.kind : 'termin') : it.type;
  function setDest(it, v) {
    const [type, kind] = v.split(':');
    it.type = type;
    if (kind) it.kind = kind;
  }
  const iconOf = it => it.type === 'event' ? (KIND_ICON[it.kind] || ICON.event) : ICON[it.type] || ICON.task;

  /* ---------- KI fragen ---------- */
  async function parse(text) {
    const A = App();
    const now = new Date();
    const { data, error } = await A.sb.functions.invoke('ai-parse', {
      body: { text, food: !!window.OrganizerEssen, today: A.todayS(), weekday: WEEKDAYS[now.getDay()], now: pad(now.getHours()) + ':' + pad(now.getMinutes()), modules: A.S.data.modules.map(m => ({ id: m.id, name: m.name })) }
    });
    if (error) {
      let msg = error.message;
      try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* keine JSON-Antwort */ }
      throw new Error(msg);
    }
    const items = ((data && data.items) || []).map(it => ({ ...it, type: TABLE[it.type] ? it.type : 'task' }));
    const foods = window.OrganizerEssen && data && data.foods && data.foods.length ? await window.OrganizerEssen.aiFoods(data.foods) : [];
    return items.concat(foods.map(food => ({ type: 'food', food })));
  }

  /* ---------- Spracherkennung ----------
     In der Android-App über das native Plugin (fragt nach Mikrofon-Erlaubnis), im Browser über die
     Web Speech API. Beide hören durchgehend zu, auch bei Pausen, bis stop() aufgerufen wird. */
  const Speech = (function () {
    const Cap = window.Capacitor;
    const inApp = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
    const hasNative = inApp && (Cap.PluginHeaders || []).some(p => p.name === 'SpeechRecognition');
    const Rec = inApp ? null : (window.SpeechRecognition || window.webkitSpeechRecognition);
    let listening = false, committed = '', current = '', onUpdate = null, onFail = null;
    let subs = [], rec = null, webDone = null;
    const text = () => [committed, current].filter(Boolean).join(' ').trim();
    const commit = () => { committed = text(); current = ''; };
    const upd = () => { if (onUpdate) onUpdate(text()); };

    // Android beendet die Erkennung nach jeder Sprechpause, manchmal mit einem Fehler, den das Plugin
    // nicht meldet. Ein Wächter schaut alle 0,4 s nach und startet sie neu, solange zugehört werden soll.
    let busy = false, lastActivity = 0, gapSince = 0, watch = null, checking = false;
    function nextNative() {
      if (!listening || busy) return;
      busy = true; commit(); upd();
      lastActivity = Date.now(); gapSince = 0;
      Cap.nativePromise('SpeechRecognition', 'start', { language: 'de-DE', partialResults: true, popup: false, maxResults: 1 })
        .catch(() => {}).finally(() => { busy = false; });
    }
    function startWatch() {
      if (watch) clearInterval(watch);
      watch = setInterval(async () => {
        if (!listening) { clearInterval(watch); watch = null; return; }
        if (busy || checking) return;
        checking = true;
        let on = false;
        try { const r = await Cap.nativePromise('SpeechRecognition', 'isListening', {}); on = !!(r && r.listening); } catch (e) { on = false; }
        checking = false;
        if (!listening) return;
        if (on && Date.now() - lastActivity < 15000) { gapSince = 0; return; }
        if (!gapSince) { gapSince = Date.now(); return; }
        if (Date.now() - gapSince >= 500) nextNative();
      }, 400);
    }
    function startWeb() {
      current = '';
      rec = new Rec();
      rec.lang = 'de-DE'; rec.interimResults = true; rec.continuous = true;
      rec.onresult = ev => {
        let fin = '', interim = '';
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) fin += (fin ? ' ' : '') + r[0].transcript.trim(); else interim += r[0].transcript;
        }
        current = [fin, interim.trim()].filter(Boolean).join(' ');
        upd();
      };
      rec.onerror = ev => {
        if (ev.error === 'no-speech' || ev.error === 'aborted') return; // Stille: weiter zuhören
        listening = false;
        if (onFail) onFail(ev.error === 'not-allowed' ? 'Mikrofon nicht erlaubt. Bitte im Browser freigeben.' : 'Spracherkennung: ' + ev.error);
      };
      rec.onend = () => {
        rec = null; commit(); upd();
        if (listening) { try { startWeb(); return; } catch (e) { listening = false; } }
        if (webDone) { const f = webDone; webDone = null; f(text()); }
      };
      rec.start();
    }

    return {
      available: hasNative || !!Rec,
      inApp,
      get listening() { return listening; },
      // startet das Zuhören; liefert eine Fehlermeldung oder '' bei Erfolg
      async start(initial, update, fail) {
        committed = (initial || '').trim(); current = ''; onUpdate = update; onFail = fail;
        if (hasNative) {
          try {
            let p = await Cap.nativePromise('SpeechRecognition', 'checkPermissions', {});
            if (p.speechRecognition !== 'granted') p = await Cap.nativePromise('SpeechRecognition', 'requestPermissions', {});
            if (p.speechRecognition !== 'granted') return 'Ohne Mikrofon-Erlaubnis geht es nicht. Du kannst sie in den Android-Einstellungen bei der App „Organizer“ erlauben.';
          } catch (e) { return 'Mikrofon-Erlaubnis: ' + (e.message || e); }
          subs = [
            Cap.addListener('SpeechRecognition', 'partialResults', d => { if (listening && d && d.matches && d.matches[0]) { current = d.matches[0]; lastActivity = Date.now(); upd(); } }),
            Cap.addListener('SpeechRecognition', 'listeningState', d => { if (d && d.status === 'started') lastActivity = Date.now(); })
          ];
          listening = true; nextNative(); startWatch();
        } else if (Rec) {
          listening = true;
          try { startWeb(); } catch (e) { listening = false; return 'Spracherkennung: ' + (e.message || e); }
        } else return 'Spracherkennung ist hier nicht verfügbar.';
        return '';
      },
      // hört auf und liefert den ganzen erkannten Text
      stop() {
        return new Promise(resolve => {
          if (!listening) { resolve(text()); return; }
          listening = false;
          if (hasNative) {
            if (watch) { clearInterval(watch); watch = null; }
            Cap.nativePromise('SpeechRecognition', 'stop', {}).catch(() => {});
            setTimeout(() => { commit(); subs.forEach(s => s.remove()); subs = []; resolve(text()); }, 700); // auf das letzte Ergebnis warten
          } else if (rec) {
            webDone = resolve;
            try { rec.stop(); } catch (e) { webDone = null; resolve(text()); }
            setTimeout(() => { if (webDone) { webDone = null; resolve(text()); } }, 2000);
          } else resolve(text());
        });
      }
    };
  })();

  /* ---------- Bestätigungs-Fenster ---------- */
  function confirmItems(items, heard) {
    const A = App();
    const { el, S } = A;
    const today = A.todayS();
    const rows = items.map(it => ({ it, keep: true }));
    const list = el('div', { class: 'ai-list' });
    const saveBtn = el('button', { class: 'btn', type: 'button', onclick: save });
    const errLine = el('p', { class: 'ai-status err' });
    const bg = el('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) close(); } },
      el('div', { class: 'modal ai-modal', role: 'dialog', 'aria-modal': 'true' },
        el('h2', {}, 'Das trage ich ein'),
        heard ? el('p', { class: 'ai-heard' }, el('span', {}, 'Verstanden: '), '„' + heard + '“') : null,
        list, errLine,
        el('div', { class: 'modal-actions' }, saveBtn,
          el('button', { class: 'ghost', type: 'button', onclick: close }, 'Verwerfen'),
          el('span', { class: 'spacer' }),
          heard ? el('button', { class: 'ghost', type: 'button', onclick: () => { close(); openTyping(heard); } }, 'Text ändern') : null)));
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    function close() { document.removeEventListener('keydown', onKey); bg.remove(); }
    function refresh() {
      const n = rows.filter(r => r.keep).length;
      saveBtn.textContent = n ? (n === 1 ? '1 Eintrag speichern' : n + ' Einträge speichern') : 'Nichts ausgewählt';
      saveBtn.disabled = !n;
    }
    rows.forEach(r => {
      if (r.it.type === 'food') { addFood(r); return; }
      const title = el('input', { class: 'ai-title', type: 'text', value: r.it.title || '', 'aria-label': 'Titel', oninput: () => { r.it.title = title.value; } });
      const m = r.it.module_id ? S.data.modules.find(x => x.id === r.it.module_id) : null;
      const when = el('span', {}, describe(r.it));
      const dest = el('select', { class: 'ai-dest', 'aria-label': 'Wohin', onchange: () => { setDest(r.it, dest.value); when.textContent = describe(r.it); } },
        DEST.map(([v, l]) => el('option', { value: v }, l)));
      dest.value = destOf(r.it);
      const line = el('div', { class: 'ai-item' },
        el('div', { class: 'ai-txt' }, dest, title,
          el('small', {}, when, m ? el('span', { class: 'chip', style: `--c:${m.color || '#888'}` }, el('i'), m.name) : null)));
      line.append(removeButton(r, line));
      list.append(line);
    });
    function addFood(r) {
      const line = el('div', { class: 'ai-item' }, window.OrganizerEssen.aiLine(r.it.food));
      line.append(removeButton(r, line));
      list.append(line);
    }
    function removeButton(r, line) {
      const rm = el('button', { class: 'ghost ai-undo', type: 'button', title: 'Entfernen', 'aria-label': 'Entfernen', onclick: () => {
        r.keep = !r.keep; line.classList.toggle('undone', !r.keep); rm.textContent = r.keep ? '✕' : '↺'; rm.title = r.keep ? 'Entfernen' : 'Doch eintragen'; refresh();
      } }, '✕');
      return rm;
    }
    refresh();
    document.body.append(bg);
    async function save() {
      const bad = rows.map(r => r.keep && r.it.type === 'food' ? window.OrganizerEssen.aiCheck(r.it.food) : '').find(Boolean);
      if (bad) { errLine.textContent = bad; return; }
      saveBtn.disabled = true; errLine.textContent = '';
      let ok = 0;
      for (const r of rows) {
        if (!r.keep) continue;
        let row;
        if (r.it.type === 'food') {
          try { await window.OrganizerEssen.aiSave(r.it.food); row = true; } catch (e) { console.error(e); }
        } else row = await A.dbInsert(TABLE[r.it.type], toRow(r.it, today));
        if (row) { ok++; r.keep = false; }
      }
      if (rows.some(r => r.keep)) { errLine.textContent = 'Nicht alles konnte gespeichert werden. Nochmal versuchen?'; refresh(); return; }
      close();
      A.toast(ok === 1 ? 'Eingetragen' : ok + ' Einträge eingetragen');
    }
  }

  /* ---------- Fenster zum Tippen (Ersatz, wenn es keine Spracherkennung gibt, und für „Text ändern“) ---------- */
  function openTyping(initial, note) {
    const A = App();
    if (!A) return;
    const { el } = A;
    const input = el('textarea', { rows: 3, class: 'ai-input', placeholder: 'z. B. „Morgen 14 Uhr Zahnarzt und bis Freitag Übungsblatt Mathe abgeben“ oder „2 Eier und 1 Brötchen“', 'aria-label': 'Was soll eingetragen werden?' });
    input.value = initial || '';
    const status = el('p', { class: 'ai-status' }, note || '');
    const goBtn = el('button', { class: 'btn', type: 'submit' }, '✨ Weiter');
    const form = el('form', { onsubmit: e => { e.preventDefault(); go(); } },
      input,
      el('div', { class: 'modal-actions' }, goBtn, el('span', { class: 'spacer' }), el('button', { class: 'ghost', type: 'button', onclick: close }, 'Schließen')),
      status);
    const bg = el('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) close(); } },
      el('div', { class: 'modal ai-modal', role: 'dialog', 'aria-modal': 'true' }, el('h2', {}, '✨ Mit KI eintragen'), form));
    const onKey = e => {
      if (e.key === 'Escape') close();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && document.activeElement === input) { e.preventDefault(); go(); }
    };
    document.addEventListener('keydown', onKey);
    document.body.append(bg);
    if (!touch()) setTimeout(() => input.focus(), 30);
    function close() { document.removeEventListener('keydown', onKey); bg.remove(); }
    async function go() {
      const text = input.value.trim();
      if (!text || goBtn.disabled) return;
      goBtn.disabled = true; input.disabled = true;
      status.className = 'ai-status'; status.textContent = 'Die KI denkt nach …';
      try {
        const items = await parse(text);
        if (!items.length) { status.textContent = 'Ich habe darin nichts zum Eintragen gefunden. Versuch es etwas genauer.'; return; }
        close();
        confirmItems(items, '');
      } catch (err) {
        console.error(err);
        status.className = 'ai-status err'; status.textContent = err.message || String(err);
      } finally { goBtn.disabled = false; input.disabled = false; }
    }
  }

  /* ---------- Der Knopf ---------- */
  const SVG = {
    mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M19 11a7 7 0 0 1-14 0"/><path d="M12 18v3"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/>',
    busy: '<path d="M12 3a9 9 0 1 0 9 9" />'
  };
  function svg(name) {
    const t = document.createElement('template');
    t.innerHTML = '<svg class="ai-fab-ic" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + SVG[name] + '</svg>';
    return t.content.firstChild;
  }
  let state = 'idle', bubble = null;
  function setState(btn, s, label) {
    state = s;
    btn.classList.toggle('ai-listening', s === 'listening');
    btn.classList.toggle('ai-busy', s === 'busy');
    btn.replaceChildren(svg(s === 'listening' ? 'stop' : s === 'busy' ? 'busy' : 'mic'));
    const l = label || (s === 'listening' ? 'Fertig gesprochen' : s === 'busy' ? 'Die KI denkt nach' : 'Mit KI eintragen: antippen und sprechen');
    btn.setAttribute('aria-label', l); btn.title = l;
  }
  function showBubble(text) {
    if (!bubble) { bubble = document.createElement('div'); bubble.className = 'ai-bubble'; bubble.setAttribute('aria-live', 'polite'); document.body.append(bubble); }
    bubble.textContent = text;
  }
  function hideBubble() { if (bubble) { bubble.remove(); bubble = null; } }

  async function fabClick(e) {
    const btn = e.currentTarget;
    const A = App();
    if (!A || state === 'busy') return;
    if (!Speech.available) { openTyping(''); return; }
    if (state === 'idle') {
      showBubble('Ich höre zu … Tipp nochmal auf den Knopf, wenn du fertig bist.');
      setState(btn, 'listening');
      const err = await Speech.start('', t => showBubble(t || 'Ich höre zu …'), msg => { hideBubble(); setState(btn, 'idle'); A.toast(msg, 'error', 4500); });
      if (err) { hideBubble(); setState(btn, 'idle'); A.toast(err, 'error', 5000); }
      return;
    }
    // state === 'listening': fertig gesprochen
    setState(btn, 'busy');
    const text = (await Speech.stop()).trim();
    if (!text) { hideBubble(); setState(btn, 'idle'); A.toast('Ich habe nichts verstanden. Nochmal versuchen?'); return; }
    showBubble('„' + text + '“ … die KI denkt nach');
    try {
      const items = await parse(text);
      hideBubble(); setState(btn, 'idle');
      // nichts gefunden: den verstandenen Text zeigen, damit man sieht, ob schon die Spracherkennung falsch gehört hat
      if (!items.length) { openTyping(text, 'Daraus konnte ich nichts eintragen. So habe ich dich verstanden. Korrigier den Text und tipp auf „Weiter“.'); return; }
      confirmItems(items, text);
    } catch (err) {
      console.error(err);
      hideBubble(); setState(btn, 'idle');
      A.toast(err.message || String(err), 'error', 5000);
    }
  }
  function fabIcon() { return svg('mic'); }

  window.OrganizerAI = { open: openTyping, fabClick, fabIcon };
})();
