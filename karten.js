'use strict';
/* Karteikarten pro Modul. Die Karten liegen in der Tabelle flashcards.
   Lernen nach dem Karteikasten-Prinzip: Gewusste Karten wandern ein Fach weiter und kommen
   erst nach einigen Tagen wieder, nicht gewusste zurück in Fach 1.
   Hauptweg für neue Karten: In NotebookLM erstellen, dort als CSV-Datei herunterladen und hier
   hochladen. Das liest die App selbst, ganz ohne KI-Aufruf.
   Die Supabase-Funktion "ai-karten" ist die Zusatzoption. Sie schlägt Karten aus Notizen oder eingefügtem Text vor.
   Gespeichert wird erst, was Tim auswählt. */
(function () {
  const WAIT = { 1: 1, 2: 3, 3: 7, 4: 14, 5: 30 }; // Tage bis zur nächsten Wiederholung je Fach
  const MAX_TEXT = 60000;
  const app = () => window.OrganizerApp;

  const all = () => app().S.data.flashcards || [];
  const ofModule = id => all().filter(c => (c.module_id || null) === (id || null))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const isDue = c => c.due_date <= app().todayS();
  const cards = n => n === 1 ? '1 Karte' : n + ' Karten';
  function inDays(n) {
    const d = new Date(); d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /* ---------- Karte anlegen und bearbeiten ---------- */
  function edit(card, moduleId) {
    const A = app();
    A.openModal({
      title: card ? 'Karte bearbeiten' : 'Neue Karte',
      fields: [
        { key: 'front', label: 'Vorderseite (Frage)', type: 'textarea', value: card ? card.front : '', required: true },
        { key: 'back', label: 'Rückseite (Antwort)', type: 'textarea', value: card ? card.back : '', required: true },
        { key: 'module_id', label: 'Modul', type: 'select', value: card ? card.module_id : moduleId || '', options: A.moduleOptions() }
      ],
      onSave: async v => {
        const row = { front: v.front, back: v.back, module_id: v.module_id || null };
        const ok = card ? await A.dbUpdate('flashcards', card.id, row) : await A.dbInsert('flashcards', row);
        if (!ok) return 'Speichern hat nicht geklappt.';
      },
      onDelete: card ? () => A.dbDelete('flashcards', card.id) : null,
      deleteConfirm: 'Karte löschen?'
    });
  }

  /* ---------- Lernen ---------- */
  function learn(list, title) {
    const A = app(), el = A.el;
    if (!list.length) return;
    let queue = shuffle(list);
    const total = queue.length;
    const again = new Set();   // Karten, die in dieser Runde nicht gewusst wurden
    let known = 0, open = false, busy = false;

    const bar = el('div');
    const count = el('span', { class: 'kk-count' });
    const stage = el('div', { class: 'kk-stage' });
    const box = el('div', { class: 'kk-learn', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Karteikarten lernen' },
      el('div', { class: 'kk-top' }, el('b', {}, title), count,
        el('button', { class: 'ghost icon-btn', type: 'button', onclick: close, 'aria-label': 'Beenden', title: 'Beenden' }, A.icon('x', 18))),
      el('div', { class: 'progress' }, bar), stage);
    const onKey = e => {
      if (e.key === 'Escape') { close(); return; }
      if (!queue.length) return;
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) flip(); }
      else if (open && e.key === 'ArrowLeft') answer(false);
      else if (open && e.key === 'ArrowRight') answer(true);
    };
    document.addEventListener('keydown', onKey);
    document.body.append(box);
    document.body.classList.add('kk-open');
    draw();

    function close() {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('kk-open');
      box.remove();
      A.render();
    }
    function flip() { open = !open; draw(); }
    async function answer(ok) {
      if (busy || !queue.length) return;
      const c = queue[0];
      let patch = null;
      if (!ok) patch = { box: 1, due_date: A.todayS() };
      else if (again.has(c.id)) patch = { box: 1, due_date: inDays(WAIT[1]) };
      else if (isDue(c)) { const n = Math.min(5, c.box + 1); patch = { box: n, due_date: inDays(WAIT[n]) }; }
      // Vorzeitig gewusste Karten behalten ihr Fach und ihren Termin
      if (patch) {
        busy = true;
        const row = await A.dbUpdate('flashcards', c.id, { ...patch, reviewed_at: new Date().toISOString() });
        busy = false;
        if (!row) return; // Fehlermeldung kommt von dbUpdate, die Karte bleibt liegen
      }
      queue.shift();
      if (ok) known++; else { again.add(c.id); queue.push(c); }
      open = false;
      draw();
    }
    function draw() {
      bar.style.width = Math.round(known / total * 100) + '%';
      count.textContent = known + ' von ' + total;
      if (!queue.length) {
        const first = total - again.size;
        stage.replaceChildren(el('div', { class: 'kk-done' },
          el('h2', {}, 'Geschafft!'),
          el('p', {}, again.size ? `${first} von ${total} gleich gewusst. Die anderen kommen morgen wieder.` : 'Du hast alles gleich gewusst.'),
          el('button', { class: 'btn', type: 'button', onclick: close }, 'Fertig')));
        return;
      }
      const c = queue[0];
      stage.replaceChildren(
        el('button', { class: 'kk-card' + (open ? ' open' : ''), type: 'button', onclick: flip },
          el('span', { class: 'kk-side' }, open ? 'Antwort' : 'Frage'),
          open ? el('span', { class: 'kk-q' }, c.front) : null,
          el('span', { class: 'kk-text' }, open ? c.back : c.front),
          open ? null : el('span', { class: 'kk-tip' }, 'Tippen zum Umdrehen')),
        el('div', { class: 'kk-answer' }, open
          ? [el('button', { class: 'btn kk-no', type: 'button', onclick: () => answer(false) }, 'Nochmal'),
            el('button', { class: 'btn kk-yes', type: 'button', onclick: () => answer(true) }, 'Gewusst')]
          : el('button', { class: 'btn', type: 'button', onclick: flip }, 'Antwort zeigen')));
    }
  }

  /* ---------- Vorschläge auswählen und speichern ---------- */
  function say(node, text, err) { node.textContent = text; node.classList.toggle('err', !!err); }
  function choose(m, body, close, list, info) {
    const A = app(), el = A.el;
    const rows = list.map(c => ({ c, box: el('input', { type: 'checkbox', checked: true, onchange: label }) }));
    const st = el('p', { class: 'kk-status', role: 'status' });
    const save = el('button', { class: 'btn', type: 'button', onclick: store });
    const chosen = () => rows.filter(r => r.box.checked).map(r => r.c);
    function label() { const n = chosen().length; save.textContent = cards(n) + ' speichern'; save.disabled = !n; }
    async function store() {
      save.disabled = true;
      const { data, error } = await A.sb.from('flashcards').insert(chosen().map(c => ({ front: c.front, back: c.back, module_id: m.id }))).select();
      if (error) { console.error(error); say(st, 'Speichern hat nicht geklappt: ' + error.message, true); save.disabled = false; return; }
      data.forEach(r => A.upsertLocal('flashcards', r));
      close(); A.render();
      A.toast(cards(data.length) + ' gespeichert', 'ok');
    }
    label();
    body.replaceChildren(
      el('p', { class: 'hint' }, info),
      el('div', { class: 'kk-picks' }, rows.map(r => el('label', { class: 'kk-pick' }, r.box, el('span', {}, el('b', {}, r.c.front), el('span', {}, r.c.back))))),
      st,
      el('div', { class: 'modal-actions kk-sticky' }, save, el('span', { class: 'spacer' }), el('button', { class: 'ghost', type: 'button', onclick: close }, 'Verwerfen')));
  }

  /* ---------- Karten aus NotebookLM (CSV-Datei oder eingefügter Text, ohne KI) ---------- */
  function splitRows(text, sep) {
    const rows = [];
    let row = [], cell = '', quoted = false;
    const endRow = () => { row.push(cell); if (row.some(x => x.trim())) rows.push(row.map(x => x.trim())); row = []; cell = ''; };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch !== '"') cell += ch;
        else if (text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; }
      else if (ch === sep) { row.push(cell); cell = ''; }
      else if (ch === '\n') endRow();
      else cell += ch;
    }
    endRow();
    return rows;
  }
  // Liefert die Karten und wie viele Zeilen nicht lesbar waren. Das Trennzeichen wird erkannt:
  // Es gewinnt das, bei dem die meisten Zeilen gleich viele Spalten haben (mindestens zwei).
  // Bei Gleichstand zählen genau zwei Spalten, danach das Zeichen, das in der ersten Zeile zuerst kommt.
  function readCards(raw) {
    const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    let best = { good: [], bad: 0, two: false };
    for (const sep of ['\t', ',', ';']) {
      const rows = splitRows(text, sep), n = {};
      rows.forEach(r => { if (r.length > 1) n[r.length] = (n[r.length] || 0) + 1; });
      const width = Number(Object.keys(n).sort((a, b) => n[b] - n[a])[0]);
      const good = rows.filter(r => r.length === width);
      const two = width === 2, tie = good.length && good.length === best.good.length;
      if (good.length > best.good.length || (tie && (two !== best.two ? two : good[0][0].length < best.good[0][0].length))) best = { good, bad: rows.length - good.length, two };
    }
    const HEAD = /^(front|back|question|answer|term|definition|frage|antwort|vorderseite|rückseite|begriff)$/i;
    const good = best.good.slice();
    if (good.length && HEAD.test(good[0][0]) && HEAD.test(good[0][1])) good.shift();
    const list = good.filter(r => r[0] && r[1] && r[0].length <= 2000 && r[1].length <= 4000).map(r => ({ front: r[0], back: r[1] }));
    return { list, bad: best.bad + good.length - list.length };
  }
  async function readFile(f) {
    const buf = await f.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) { return new TextDecoder('windows-1252').decode(buf); } // z. B. in Excel neu gespeichert
  }
  function importCards(m) {
    const A = app(), el = A.el;
    const status = el('p', { class: 'kk-status', role: 'status' });
    const file = el('input', { type: 'file', class: 'hidden', onchange: async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      if (f.size > 5e6 || /\.(pdf|docx?|xlsx?|pptx?|png|jpe?g|zip)$/i.test(f.name)) { say(status, 'Das ist keine CSV-Datei. Nimm die Datei, die NotebookLM bei den Lernkarten herunterlädt.', true); return; }
      try { take(await readFile(f)); } catch (err) { console.error(err); say(status, 'Die Datei ließ sich nicht lesen.', true); }
    } });
    const paste = el('textarea', { rows: 4, placeholder: 'Eine Karte pro Zeile: Frage; Antwort', 'aria-label': 'Karten einfügen' });
    const body = el('div', {},
      el('ol', { class: 'kk-steps' },
        el('li', {}, m.notebooklm_url ? el('a', { href: m.notebooklm_url, target: '_blank', rel: 'noopener' }, 'NotebookLM öffnen') : 'NotebookLM am PC öffnen', ' und im Bereich „Studio“ auf „Lernkarten“ klicken.'),
        el('li', {}, 'Die fertigen Lernkarten öffnen und auf „Herunterladen“ klicken.'),
        el('li', {}, 'Die CSV-Datei hier auswählen.')),
      el('button', { class: 'btn kk-wide', type: 'button', onclick: () => file.click() }, A.icon('upload', 16), ' CSV-Datei auswählen'), file,
      status,
      el('details', { class: 'kk-paste' }, el('summary', {}, 'Oder Karten als Text einfügen'), paste,
        el('button', { class: 'btn sec', type: 'button', onclick: () => take(paste.value) }, 'Übernehmen')),
      el('div', { class: 'modal-actions' }, el('span', { class: 'spacer' }), el('button', { class: 'ghost', type: 'button', onclick: close }, 'Abbrechen')));
    const bg = el('div', { class: 'modal-bg' },
      el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, el('h2', {}, 'Karten aus NotebookLM'), body));
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    document.body.append(bg);
    function close() { document.removeEventListener('keydown', onKey); bg.remove(); }
    function take(text) {
      const { list, bad } = readCards(text);
      if (!list.length) { say(status, 'Darin habe ich keine Karten gefunden. Jede Zeile braucht eine Frage und eine Antwort.', true); return; }
      const key = c => c.front + '\n' + c.back;
      const have = new Set(ofModule(m.id).map(key));
      const fresh = list.filter(c => !have.has(key(c)) && have.add(key(c)));
      const dup = list.length - fresh.length;
      if (!fresh.length) { say(status, 'Diese Karten hast du alle schon.', true); return; }
      choose(m, body, close, fresh, [cards(fresh.length) + ' gefunden.', dup ? cards(dup) + ' doppelt, weggelassen.' : '', bad ? (bad === 1 ? '1 Zeile war' : bad + ' Zeilen waren') + ' nicht lesbar.' : '', 'Nimm den Haken bei Karten weg, die du nicht willst.'].filter(Boolean).join(' '));
    }
  }

  /* ---------- Karten von der KI (Zusatzoption) ---------- */
  function generate(m) {
    const A = app(), el = A.el;
    const notes = A.S.data.notes.filter(n => n.module_id === m.id && (n.content || '').trim())
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    const picks = notes.map(n => ({ n, box: el('input', { type: 'checkbox', checked: true }) }));
    const extra = el('textarea', { rows: notes.length ? 4 : 8, placeholder: 'Text aus deinem Skript oder aus NotebookLM hier einfügen', 'aria-label': 'Text für die Karten' });
    const amount = el('select', { 'aria-label': 'Anzahl' }, [5, 10, 20, 30].map(n => el('option', { value: n }, 'bis zu ' + n)));
    amount.value = '10';
    const status = el('p', { class: 'kk-status', role: 'status' });
    const go = el('button', { class: 'btn', type: 'submit' }, A.icon('sparkle', 16), ' Karten erstellen');
    const body = el('div');
    const form = el('form', { onsubmit: e => { e.preventDefault(); run(); } },
      picks.length ? el('div', { class: 'field' }, el('span', {}, 'Aus diesen Notizen'),
        el('div', { class: 'kk-picks' }, picks.map(p => el('label', { class: 'check' }, p.box, p.n.title || 'Ohne Titel')))) : null,
      el('label', { class: 'field' }, el('span', {}, picks.length ? 'Zusätzlicher Text (optional)' : 'Lernstoff'), extra),
      el('label', { class: 'field' }, el('span', {}, 'Wie viele Karten?'), amount),
      el('p', { class: 'hint' }, 'Das verbraucht etwas KI-Guthaben. Karten aus NotebookLM hochzuladen kostet nichts.'),
      status,
      el('div', { class: 'modal-actions' }, go, el('span', { class: 'spacer' }), el('button', { class: 'ghost', type: 'button', onclick: close }, 'Abbrechen')));
    body.append(form);
    const bg = el('div', { class: 'modal-bg' },
      el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, el('h2', {}, 'Karten mit KI erstellen'), body));
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    document.body.append(bg);
    function close() { document.removeEventListener('keydown', onKey); bg.remove(); }

    async function run() {
      if (go.disabled) return;
      const text = [...picks.filter(p => p.box.checked).map(p => (p.n.title ? p.n.title + '\n' : '') + p.n.content), extra.value.trim()].filter(Boolean).join('\n\n');
      if (!text.trim()) { say(status, picks.length ? 'Wähle eine Notiz aus oder füge Text ein.' : 'Füge zuerst Text ein.', true); return; }
      if (text.length > MAX_TEXT) { say(status, `Das ist zu viel Text auf einmal (${text.length.toLocaleString('de-DE')} von höchstens ${MAX_TEXT.toLocaleString('de-DE')} Zeichen). Nimm einen Teil davon.`, true); return; }
      go.disabled = true;
      say(status, 'Die KI schreibt deine Karten. Das kann bis zu einer Minute dauern.');
      try {
        const { data, error } = await A.sb.functions.invoke('ai-karten', {
          body: { text, module: m.name, count: Number(amount.value), existing: ofModule(m.id).slice(-200).map(c => c.front) }
        });
        if (error) {
          let msg = 'Die KI ist gerade nicht erreichbar.';
          try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* keine JSON-Antwort */ }
          throw new Error(msg);
        }
        const list = (data && data.cards) || [];
        if (!list.length) { say(status, 'Daraus konnte die KI keine Karten machen. Versuch es mit mehr Text.', true); return; }
        choose(m, body, close, list, 'Lies kurz drüber, die KI kann sich irren. Nimm den Haken bei Karten weg, die du nicht willst.');
      } catch (err) {
        console.error(err);
        say(status, err.message || String(err), true);
      } finally { go.disabled = false; }
    }
  }

  /* ---------- Reiter „Karten“ im Modul ---------- */
  function cardRow(c) {
    const el = app().el;
    return el('div', { class: 'row' },
      el('div', { class: 'grow', onclick: () => edit(c) },
        el('div', { class: 'title' }, c.front), el('div', { class: 'meta kk-back' }, c.back)),
      el('span', { class: 'kk-box', title: 'Fach ' + c.box + ' von 5' }, 'Fach ' + c.box));
  }
  function moduleTab(m) {
    const A = app(), el = A.el;
    const list = ofModule(m.id), due = list.filter(isDue);
    const make = [
      el('button', { class: 'btn' + (list.length ? ' sec' : ''), type: 'button', onclick: () => importCards(m) }, A.icon('upload', 16), ' Aus NotebookLM'),
      el('button', { class: 'btn sec', type: 'button', onclick: () => edit(null, m.id) }, '+ Karte'),
      el('button', { class: 'ghost', type: 'button', onclick: () => generate(m) }, A.icon('sparkle', 16), ' Mit KI')];
    if (!list.length) return el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', {}, 'Karteikarten')),
      el('p', { class: 'hint' }, 'Noch keine Karten. Erstelle sie in NotebookLM und lade sie hier hoch, das verbraucht kein KI-Guthaben.'),
      el('div', { class: 'day-actions' }, make));
    return el('div', {},
      el('section', { class: 'card' },
        el('div', { class: 'big-stats' },
          el('div', {}, el('b', {}, due.length), el('span', {}, 'heute dran')),
          el('div', {}, el('b', {}, list.length), el('span', {}, 'insgesamt')),
          el('div', {}, el('b', {}, list.filter(c => c.box >= 4).length), el('span', {}, 'sitzen gut'))),
        el('div', { class: 'day-actions' },
          due.length ? el('button', { class: 'btn', type: 'button', onclick: () => learn(due, m.name) }, cards(due.length) + ' lernen') : null,
          el('button', { class: 'btn' + (due.length ? ' sec' : ''), type: 'button', onclick: () => learn(list, m.name) }, 'Alle durchgehen'))),
      el('section', { class: 'card' },
        el('div', { class: 'card-head' }, el('h2', {}, 'Alle Karten')),
        el('div', { class: 'day-actions kk-make' }, make),
        list.map(cardRow)));
  }

  /* ---------- Übersicht auf der Seite „Klausuren“ ---------- */
  function overview() {
    const A = app(), el = A.el;
    const groups = [...A.S.data.modules].sort((a, b) => a.name.localeCompare(b.name)).concat({ id: null, name: 'Ohne Modul' })
      .map(m => ({ m, list: ofModule(m.id) })).filter(g => g.list.length);
    if (!groups.length) return null;
    return el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', {}, 'Karteikarten')),
      groups.map(({ m, list }) => {
        const due = list.filter(isDue);
        const text = [el('div', { class: 'title' }, m.name), el('div', { class: 'meta' }, due.length ? `${due.length} heute dran, ${list.length} insgesamt` : `Heute nichts dran, ${list.length} insgesamt`)];
        return el('div', { class: 'row kk-mod' },
          m.id ? el('a', { class: 'grow', href: '#module/' + m.id + '/karten' }, text) : el('div', { class: 'grow' }, text),
          el('button', { class: 'btn small' + (due.length ? '' : ' sec'), type: 'button', onclick: () => learn(due.length ? due : list, m.name) }, due.length ? 'Lernen' : 'Durchgehen'));
      }));
  }

  window.OrganizerKarten = { moduleTab, overview, count: id => ofModule(id).length };
})();
