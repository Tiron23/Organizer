'use strict';
/* KI-Eingabe: Tim spricht oder tippt einen Satz, die Supabase-Funktion "ai-parse"
   macht daraus Aufgaben, Termine und Lerneinheiten, und diese werden sofort eingetragen.
   Jeder Eintrag lässt sich direkt danach rückgängig machen. */
(function () {
  const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const ICON = { task: '✅', event: '📅', study: '📚' };
  const KIND_ICON = { termin: '📅', vorlesung: '🎓', abgabe: '📤', klausur: '📝' };
  const TABLE = { task: 'tasks', event: 'events', study: 'study_items' };
  const pad = n => String(n).padStart(2, '0');
  const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const isTime = s => typeof s === 'string' && /^\d{1,2}:\d{2}$/.test(s);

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

  function describe(type, row) {
    const d = s => new Date(s.length === 10 ? s + 'T12:00' : s).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
    const t = s => new Date(s).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    if (type === 'task') return row.due_date ? 'Aufgabe, bis ' + d(row.due_date) : 'Aufgabe';
    if (type === 'study') return 'Lernplan, ' + d(row.planned_date) + (row.duration_min ? ', ' + row.duration_min + ' min' : '');
    return d(row.start_at) + (row.all_day ? ', ganztägig' : ', ' + t(row.start_at) + (row.end_at ? '–' + t(row.end_at) : '')) + (row.location ? ', ' + row.location : '');
  }

  function open() {
    const A = window.OrganizerApp;
    if (!A) return;
    const { el, S } = A;
    // Spracherkennung: in der Android-App über das native Plugin (fragt nach Mikrofon-Erlaubnis),
    // im Browser über die Web Speech API. Beide hören durchgehend zu, auch bei Pausen,
    // bis Tim auf „Fertig“ tippt. Danach steht der Text im Feld und wird erst mit „Eintragen“ gesendet.
    const Cap = window.Capacitor;
    const inApp = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
    const hasNative = inApp && (Cap.PluginHeaders || []).some(p => p.name === 'SpeechRecognition');
    const Rec = inApp ? null : (window.SpeechRecognition || window.webkitSpeechRecognition);
    const canSpeak = hasNative || !!Rec;
    const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    let rec = null;

    const input = el('textarea', { rows: 3, class: 'ai-input', placeholder: 'z. B. „Morgen 14 Uhr Zahnarzt und bis Freitag Übungsblatt Mathe abgeben“', 'aria-label': 'Was soll eingetragen werden?' });
    const status = el('p', { class: 'ai-status' });
    const list = el('div', { class: 'ai-list' });
    const goBtn = el('button', { class: 'btn', type: 'submit' }, '✨ Eintragen');
    const micBtn = canSpeak ? el('button', { class: 'btn sec ai-mic', type: 'button', onclick: toggleMic, 'aria-label': 'Sprechen' }, '🎤 Sprechen') : null;
    const hint = canSpeak ? null : el('p', { class: 'ai-hint' }, inApp
      ? 'Für den Sprechen-Knopf brauchst du die neue Version der App. Bis dahin: ins Feld tippen und das Mikrofon der Tastatur nutzen.'
      : 'Tipp zum Sprechen auf das Mikrofon deiner Tastatur.');
    const form = el('form', { onsubmit: e => { e.preventDefault(); run(); } },
      input, hint,
      el('div', { class: 'modal-actions' }, goBtn, micBtn, el('span', { class: 'spacer' }), el('button', { class: 'ghost', type: 'button', onclick: close }, 'Schließen')),
      status, list);
    const bg = el('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) close(); } },
      el('div', { class: 'modal ai-modal', role: 'dialog', 'aria-modal': 'true' }, el('h2', {}, '✨ Mit KI eintragen'), form));
    const onKey = e => {
      if (e.key === 'Escape') close();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && document.activeElement === input) { e.preventDefault(); run(); }
    };
    document.addEventListener('keydown', onKey);
    document.body.append(bg);
    // Am Handy nicht automatisch ins Feld springen, sonst klappt die Tastatur hoch.
    if (!touch) setTimeout(() => input.focus(), 30);

    function close() { stopMic(); document.removeEventListener('keydown', onKey); bg.remove(); }

    let listening = false;
    let committed = '';   // fertig erkannter Text aus früheren Abschnitten
    let current = '';     // Text des laufenden Abschnitts
    let nativeSubs = [];
    const show = () => { input.value = [committed, current].filter(Boolean).join(' '); };
    const commit = () => { committed = [committed, current].filter(Boolean).join(' ').trim(); current = ''; };

    function setMicUi(on) {
      micBtn.textContent = on ? '⏹ Fertig' : '🎤 Sprechen';
      micBtn.classList.toggle('rec', on);
    }
    function finishUi() {
      setMicUi(false);
      status.className = 'ai-status';
      status.textContent = input.value.trim() ? 'Prüf den Text kurz und tipp dann auf „✨ Eintragen“.' : '';
      if (!touch) input.focus();
    }
    function stopMic() {
      if (!listening) return;
      listening = false;
      if (hasNative) {
        if (watch) { clearInterval(watch); watch = null; }
        Cap.nativePromise('SpeechRecognition', 'stop', {}).catch(() => {});
        // kurz auf das letzte Ergebnis warten, dann aufräumen
        setTimeout(() => { commit(); show(); nativeSubs.forEach(s => s.remove()); nativeSubs = []; finishUi(); }, 700);
      } else if (rec) { try { rec.stop(); } catch (e) { /* egal */ } }
    }
    async function toggleMic() {
      if (listening) { stopMic(); return; }
      committed = input.value.trim(); current = '';
      status.className = 'ai-status';
      if (hasNative) {
        try {
          let p = await Cap.nativePromise('SpeechRecognition', 'checkPermissions', {});
          if (p.speechRecognition !== 'granted') p = await Cap.nativePromise('SpeechRecognition', 'requestPermissions', {});
          if (p.speechRecognition !== 'granted') { status.textContent = 'Ohne Mikrofon-Erlaubnis geht es nicht. Du kannst sie in den Android-Einstellungen bei der App „Organizer“ erlauben.'; return; }
        } catch (e) { status.textContent = 'Mikrofon-Erlaubnis: ' + (e.message || e); return; }
        nativeSubs = [
          Cap.addListener('SpeechRecognition', 'partialResults', d => { if (listening && d && d.matches && d.matches[0]) { current = d.matches[0]; lastActivity = Date.now(); show(); } }),
          Cap.addListener('SpeechRecognition', 'listeningState', d => { if (d && d.status === 'started') lastActivity = Date.now(); })
        ];
      }
      listening = true;
      setMicUi(true);
      status.textContent = 'Ich höre zu … Sprich in Ruhe, Pausen sind kein Problem. Tipp auf „Fertig“, wenn du alles gesagt hast.';
      if (hasNative) { nextNative(); startWatch(); } else startWeb();
    }
    // Android beendet die Erkennung nach jeder Sprechpause, manchmal auch mit einem Fehler,
    // den das Plugin nicht mehr meldet. Deshalb schaut ein Wächter alle 0,4 s nach, ob noch
    // zugehört wird, und startet die Erkennung neu, solange Tim nicht „Fertig“ getippt hat.
    // Der schon erkannte Text bleibt dabei erhalten und neuer Text wird angehängt.
    let nativeBusy = false, lastActivity = 0, gapSince = 0, watch = null, checking = false;
    function nextNative() {
      if (!listening || nativeBusy) return;
      nativeBusy = true;
      commit(); show();
      lastActivity = Date.now(); gapSince = 0;
      Cap.nativePromise('SpeechRecognition', 'start', { language: 'de-DE', partialResults: true, popup: false, maxResults: 1 })
        .catch(() => {})  // Fehler fängt der Wächter ab
        .finally(() => { nativeBusy = false; });
    }
    function startWatch() {
      if (watch) clearInterval(watch);
      watch = setInterval(async () => {
        if (!listening) { clearInterval(watch); watch = null; return; }
        if (nativeBusy || checking) return;
        checking = true;
        let on = false;
        try { const r = await Cap.nativePromise('SpeechRecognition', 'isListening', {}); on = !!(r && r.listening); } catch (e) { on = false; }
        checking = false;
        if (!listening) return;
        // läuft noch und hat in den letzten 15 s etwas gehört: alles gut
        if (on && Date.now() - lastActivity < 15000) { gapSince = 0; return; }
        // gestoppt (oder hängt): kurz warten, damit das letzte Ergebnis noch ankommt, dann neu starten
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
        show();
      };
      rec.onerror = ev => {
        if (ev.error === 'no-speech' || ev.error === 'aborted') return; // Stille: einfach weiter zuhören
        listening = false;
        status.textContent = ev.error === 'not-allowed' ? 'Mikrofon nicht erlaubt. Bitte im Browser freigeben oder tippen.' : 'Spracherkennung: ' + ev.error;
      };
      rec.onend = () => {
        rec = null;
        commit(); show();
        if (listening) { try { startWeb(); return; } catch (e) { listening = false; } }
        finishUi();
      };
      rec.start();
    }

    async function run() {
      if (listening) { stopMic(); await new Promise(r => setTimeout(r, 800)); }
      const text = input.value.trim();
      if (!text || goBtn.disabled) return;
      stopMic();
      goBtn.disabled = true; input.disabled = true;
      status.className = 'ai-status'; status.textContent = 'Die KI denkt nach …';
      const now = new Date();
      const today = A.todayS();
      try {
        const { data, error } = await A.sb.functions.invoke('ai-parse', {
          body: { text, today, weekday: WEEKDAYS[now.getDay()], now: pad(now.getHours()) + ':' + pad(now.getMinutes()), modules: S.data.modules.map(m => ({ id: m.id, name: m.name })) }
        });
        if (error) {
          let msg = error.message;
          try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* keine JSON-Antwort */ }
          throw new Error(msg);
        }
        const items = (data && data.items) || [];
        if (!items.length) { status.textContent = 'Ich habe darin nichts zum Eintragen gefunden. Versuch es etwas genauer.'; return; }
        let ok = 0;
        for (const it of items) {
          const type = TABLE[it.type] ? it.type : 'task';
          const row = await A.dbInsert(TABLE[type], toRow(it, today));
          if (!row) continue;
          ok++;
          list.append(resultRow(type, row));
        }
        status.textContent = ok ? (ok === 1 ? '1 Eintrag gespeichert:' : ok + ' Einträge gespeichert:') : 'Speichern hat nicht geklappt.';
        if (ok) { input.value = ''; A.toast(ok === 1 ? 'Eingetragen' : ok + ' Einträge eingetragen', 'ok'); }
      } catch (err) {
        console.error(err);
        status.className = 'ai-status err';
        status.textContent = err.message || String(err);
      } finally {
        goBtn.disabled = false; input.disabled = false;
      }
    }

    function resultRow(type, row) {
      const icon = type === 'event' ? (KIND_ICON[row.kind] || ICON.event) : ICON[type];
      const m = row.module_id ? S.data.modules.find(x => x.id === row.module_id) : null;
      const undo = el('button', { class: 'ghost ai-undo', type: 'button', onclick: async () => {
        undo.disabled = true;
        if (await A.dbDelete(TABLE[type], row.id)) { line.classList.add('undone'); undo.textContent = 'Entfernt'; }
        else undo.disabled = false;
      } }, 'Rückgängig');
      const line = el('div', { class: 'ai-item' },
        el('span', { class: 'ai-ic' }, icon),
        el('div', { class: 'ai-txt' },
          el('b', {}, row.title),
          el('small', {}, describe(type, row), m ? el('span', { class: 'chip', style: `--c:${m.color || '#888'}` }, el('i'), m.name) : null)),
        undo);
      return line;
    }
  }

  window.OrganizerAI = { open };
})();
