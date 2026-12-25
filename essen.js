'use strict';
/* Kalorientracker (Ansicht „Essen“ und Kachel auf Heute).
   Einträge stehen in der Supabase-Tabelle food_entries, das Tagesziel in food_goals. Beide lädt diese Datei selbst.
   Lebensmittel kommen aus zwei Quellen:
   - lebensmittel.json: Grundnahrungsmittel und Gerichte aus dem Bundeslebensmittelschlüssel, Suche direkt auf dem Gerät
   - Open Food Facts: Markenprodukte, nur auf Knopfdruck oder per Barcode (die Suche dort ist auf 10 Anfragen pro Minute begrenzt)
   Aufruf aus app.js: OrganizerEssen.view() und OrganizerEssen.tile().
   Aufruf aus ai.js (Sprachknopf): aiFoods, aiLine, aiCheck und aiSave. */
(function () {
  const MEALS = [['fruehstueck', 'Frühstück'], ['mittag', 'Mittagessen'], ['abend', 'Abendessen'], ['snack', 'Snacks']];
  const OFF = 'https://world.openfoodfacts.org/api/v2/product/';
  const OFF_SEARCH = 'https://search.openfoodfacts.org/search';
  const FIELDS = 'code,product_name,product_name_de,brands,nutriments,serving_quantity,product_quantity_unit';
  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
  const RELOAD_MS = 60000, PAGE = 1000;

  const F = { rows: [], goal: null, day: null, at: 0, loading: false, loaded: false, error: false, full: false, days: new Set(), foods: null };

  const app = () => window.OrganizerApp;
  const el = (...a) => app().el(...a);
  const icon = (...a) => app().icon(...a);
  const pad = n => String(n).padStart(2, '0');
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const shift = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const curDay = () => F.day || app().todayS();
  const num = v => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const r1 = n => Math.round(n * 10) / 10;
  const fmt = n => Math.round(n).toLocaleString('de-DE');
  const fmt1 = n => r1(n).toLocaleString('de-DE');
  function dayName(s) {
    const t = app().todayS();
    if (s === t) return 'Heute';
    if (s === shift(t, -1)) return 'Gestern';
    if (s === shift(t, 1)) return 'Morgen';
    return parse(s).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  function mealNow() {
    const h = new Date().getHours();
    return h < 11 ? 'fruehstueck' : h < 15 ? 'mittag' : h >= 17 && h < 22 ? 'abend' : 'snack';
  }

  /* ---------- Laden und Speichern ---------- */
  async function load() {
    if (!app().S.user || F.loading) return;
    F.loading = true;
    try {
      const [e, g] = await Promise.all([
        app().sb.from('food_entries').select('*').order('day', { ascending: false }).order('created_at', { ascending: false }).limit(PAGE),
        app().sb.from('food_goals').select('kcal').maybeSingle()
      ]);
      if (e.error) throw e.error;
      if (g.error) throw g.error;
      F.rows = e.data; F.full = e.data.length === PAGE; F.days.clear();
      F.goal = g.data ? g.data.kcal : null;
      F.loaded = true; F.error = false;
    } catch (x) {
      console.warn('Kalorien', x);
      F.error = true;
    } finally {
      F.loading = false; F.at = Date.now();
      redraw();
    }
  }
  // Ältere Tage, die nicht unter den letzten 1000 Einträgen sind, einzeln nachladen
  async function loadDay(day) {
    if (!F.full || F.days.has(day) || day > F.rows[F.rows.length - 1].day) return;
    F.days.add(day);
    const { data, error } = await app().sb.from('food_entries').select('*').eq('day', day);
    if (error) { F.days.delete(day); return app().fail(error); }
    const have = new Set(F.rows.map(r => r.id));
    F.rows.push(...data.filter(r => !have.has(r.id)));
    F.rows.sort((a, b) => b.day.localeCompare(a.day));
    redraw();
  }
  function refresh() { if (!F.loading && Date.now() - F.at > RELOAD_MS) setTimeout(load, 0); }
  function redraw() {
    if (['heute', 'essen'].includes(app().S.view)) app().render();
  }
  async function saveEntry(row, id) {
    const q = app().sb.from('food_entries');
    const { data, error } = await (id ? q.update(row).eq('id', id) : q.insert(row)).select().single();
    if (error) throw error;
    F.rows = [data].concat(F.rows.filter(r => r.id !== data.id));
    if (window.OrganizerGesundheit) window.OrganizerGesundheit.changed();
    redraw();
  }
  async function removeEntry(id) {
    const { error } = await app().sb.from('food_entries').delete().eq('id', id);
    if (error) throw error;
    F.rows = F.rows.filter(r => r.id !== id);
    if (window.OrganizerGesundheit) window.OrganizerGesundheit.changed();
    redraw();
  }
  function editGoal() {
    app().openModal({
      title: 'Tagesziel',
      fields: [{ key: 'kcal', label: 'Kalorien pro Tag (leer = kein Ziel)', type: 'number', value: F.goal, min: 0, step: 10 }],
      onSave: async v => {
        if (v.kcal != null && (v.kcal < 1 || v.kcal > 20000)) return 'Bitte eine Zahl zwischen 1 und 20.000 eingeben.';
        const { error } = await app().sb.from('food_goals').upsert({ user_id: app().S.user.id, kcal: v.kcal == null ? null : Math.round(v.kcal) });
        if (error) return error.message;
        F.goal = v.kcal == null ? null : Math.round(v.kcal);
        redraw();
      }
    });
  }

  /* ---------- Lebensmittel suchen ---------- */
  // Ein Lebensmittel: { name, unit, kcal, protein, carbs, fat } je 100 g oder ml, dazu amount als Vorschlag
  const norm = s => String(s).toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  async function foods() {
    if (F.foods) return F.foods;
    const r = await fetch('lebensmittel.json');
    if (!r.ok) throw new Error('Lebensmittelliste nicht erreichbar');
    F.foods = (await r.json()).map(([name, kcal, protein, carbs, fat]) => ({ name, kcal, protein, carbs, fat, unit: 'g', n: norm(name) }));
    return F.foods;
  }
  // Alltagswörter, für die der Lebensmittelschlüssel einen anderen Namen benutzt
  const ALIAS = { ei: 'huhnerei', eier: 'huhnerei', nudeln: 'teigwaren', nudel: 'teigwaren', pasta: 'teigwaren', spaghetti: 'teigwaren', penne: 'teigwaren', brotchen: 'weizenbrotchen' };
  function rank(list, q) {
    const words = norm(q).split(/[\s,]+/).filter(Boolean);
    const other = words.map(w => ALIAS[w] || w);
    const hits = match(list, words);
    if (other.join() === words.join()) return hits.slice(0, 30);
    const extra = match(list, other).slice(0, 10);
    return extra.concat(hits.filter(f => !extra.includes(f))).slice(0, 30);
  }
  function match(list, words) {
    return list.map(f => {
      // Der Schlüssel schreibt „Hafer Flocken“, gesucht wird oft „Haferflocken“
      const joined = f.n.replace(/[\s-]+/g, '');
      if (!words.every(w => f.n.includes(w) || joined.includes(w))) return null;
      const first = f.n.split(/[\s,(]+/)[0];
      const score = (joined === words.join('') ? -1 : first === words[0] ? 0 : joined.startsWith(words[0]) ? 1 : words.every(w => (' ' + f.n).includes(' ' + w)) ? 2 : 3) * 1000 + f.n.length;
      return { f, score };
    }).filter(Boolean).sort((a, b) => a.score - b.score).map(x => x.f);
  }
  function recent() {
    const seen = new Set(), out = [];
    for (const r of F.rows) {
      const key = r.name + '|' + r.unit;
      if (seen.has(key) || !(r.amount > 0)) continue;
      seen.add(key);
      const k = 100 / r.amount;
      out.push({ name: r.name, unit: r.unit, amount: Number(r.amount), kcal: r.kcal * k, protein: r.protein * k, carbs: r.carbs * k, fat: r.fat * k, n: norm(r.name) });
    }
    return out;
  }
  function fromOff(p) {
    const n = p.nutriments || {};
    const kcal = n['energy-kcal_100g'] != null ? num(n['energy-kcal_100g']) : n['energy_100g'] != null ? num(n['energy_100g']) / 4.184 : null;
    const name = p.product_name_de || p.product_name;
    if (kcal == null || !name) return null;
    const brand = (Array.isArray(p.brands) ? p.brands[0] : String(p.brands || '').split(',')[0] || '').replace(/^\w\w:/, '').replace(/-/g, ' ').trim()
      .replace(/(^|\s)\S/g, c => c.toUpperCase());
    const full = brand && !norm(name).includes(norm(brand)) ? name + ' (' + brand + ')' : name;
    return {
      name: full, n: norm(full),
      unit: p.product_quantity_unit === 'ml' ? 'ml' : 'g', amount: num(p.serving_quantity) || null,
      kcal, protein: num(n.proteins_100g), carbs: num(n.carbohydrates_100g), fat: num(n.fat_100g)
    };
  }
  async function offJson(url) {
    const r = await fetch(url, window.AbortSignal && AbortSignal.timeout ? { signal: AbortSignal.timeout(8000) } : {});
    if (r.status === 404) return null;
    if (r.status === 429 || r.status === 503) throw new Error('Zu viele Anfragen. Bitte in einer Minute noch einmal versuchen.');
    if (!r.ok) throw new Error('Open Food Facts antwortet gerade nicht.');
    return r.json();
  }
  async function byBarcode(code) {
    const j = await offJson(OFF + encodeURIComponent(code) + '.json?lc=de&fields=' + FIELDS);
    return j && j.product ? { found: true, food: fromOff(j.product), name: j.product.product_name_de || j.product.product_name || '' } : { found: false };
  }
  async function byText(q) {
    const j = await offJson(OFF_SEARCH + '?langs=de&page_size=25&fields=' + FIELDS + '&q=' + encodeURIComponent(q.replace(/[^\p{L}\p{N}\s]/gu, ' ') + ' countries:"en:germany"'));
    return ((j && j.hits) || []).map(fromOff).filter(Boolean);
  }

  /* ---------- Fenster ---------- */
  function sheet(title, onClose) {
    const body = el('div', {});
    const bg = el('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) close(); } },
      el('div', { class: 'modal es-modal', role: 'dialog', 'aria-modal': 'true' },
        el('div', { class: 'es-top' }, el('h2', {}, title),
          el('button', { class: 'ghost icon-btn', type: 'button', 'aria-label': 'Schließen', onclick: () => close() }, icon('x', 18))), body));
    const onKey = e => { if (e.key === 'Escape') close(); };
    let open = true;
    function close() {
      if (!open) return;
      open = false;
      document.removeEventListener('keydown', onKey); bg.remove();
      if (onClose) onClose();
    }
    document.addEventListener('keydown', onKey);
    document.body.append(bg);
    return { body, close, isOpen: () => open };
  }
  const touch = () => 'ontouchstart' in window;

  function foodRow(f, onPick) {
    return el('button', { type: 'button', class: 'es-food', onclick: () => onPick(f) },
      el('span', { class: 'grow' }, el('b', {}, f.name), el('span', {}, fmt1(f.protein) + ' g Eiweiß · ' + fmt1(f.carbs) + ' g Kohlenhydrate · ' + fmt1(f.fat) + ' g Fett')),
      el('span', { class: 'es-kcal' }, fmt(f.kcal), el('span', {}, 'kcal je 100 ' + f.unit)));
  }

  function openAdd(meal) {
    const day = curDay();
    const w = sheet('Essen eintragen');
    const pick = f => { w.close(); openAmount(f, { day, meal }); };
    const list = el('div', { class: 'es-list' });
    const input = el('input', { type: 'search', placeholder: 'z. B. Apfel, Haferflocken, Lasagne', 'aria-label': 'Lebensmittel suchen', enterkeyhint: 'search' });
    let run = 0, busy = false, timer;
    const online = el('button', { type: 'button', class: 'btn sec es-wide', onclick: searchOnline }, 'Markenprodukte suchen');
    async function show() {
      const id = ++run, q = input.value.trim();
      online.disabled = busy || q.length < 2;
      const old = recent();
      if (q.length < 2) {
        list.replaceChildren(...(old.length ? [el('div', { class: 'group-title' }, 'Zuletzt gegessen'), ...old.slice(0, 15).map(f => foodRow(f, pick))]
          : [el('p', { class: 'hint' }, 'Such nach einem Lebensmittel oder scanne den Barcode auf der Packung.')]));
        return;
      }
      let all = [], note = null;
      try { all = await foods(); } catch (e) { note = el('p', { class: 'hint' }, 'Die Lebensmittelliste lässt sich gerade nicht laden.'); }
      if (id !== run) return;
      const mine = rank(old, q).slice(0, 5), hits = rank(all, q);
      list.replaceChildren(...[
        mine.length ? el('div', { class: 'group-title' }, 'Zuletzt gegessen') : null, ...mine.map(f => foodRow(f, pick)),
        hits.length ? el('div', { class: 'group-title' }, 'Lebensmittel und Gerichte') : null, ...hits.map(f => foodRow(f, pick)),
        note || (!mine.length && !hits.length ? el('p', { class: 'hint' }, 'Nichts gefunden. Für Marken tippe auf „Markenprodukte suchen“.') : null)
      ].filter(Boolean));
    }
    async function searchOnline() {
      clearTimeout(timer);
      const id = ++run, q = input.value.trim();
      if (q.length < 2 || busy) return;
      busy = true; online.disabled = true;
      list.replaceChildren(el('p', { class: 'hint' }, 'Suche Markenprodukte …'));
      let out;
      try {
        const hits = await byText(q);
        out = hits.length ? [el('div', { class: 'group-title' }, 'Markenprodukte'), ...hits.map(f => foodRow(f, pick))] : [el('p', { class: 'hint' }, 'Kein Markenprodukt gefunden.')];
      } catch (e) { out = [el('p', { class: 'hint es-err' }, e instanceof TypeError ? 'Keine Verbindung zu Open Food Facts.' : e.message)]; }
      busy = false; online.disabled = input.value.trim().length < 2;
      if (id === run) list.replaceChildren(...out);
    }
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(show, 150); });
    w.body.append(
      el('form', { class: 'es-search', onsubmit: e => { e.preventDefault(); input.blur(); show(); } }, input,
        el('button', { type: 'button', class: 'btn', onclick: () => { w.close(); openScan({ day, meal }); } }, icon('scan', 18), 'Scannen')),
      list, online,
      el('button', { type: 'button', class: 'ghost es-wide', onclick: () => { w.close(); openOwn({ day, meal }, { name: input.value.trim() }); } }, 'Selbst eingeben'),
      source());
    show();
    if (!touch()) input.focus();
  }
  function source() {
    const a = (href, t) => el('a', { href, target: '_blank', rel: 'noopener' }, t);
    return el('p', { class: 'es-src' }, 'Daten: ', a('https://www.blsdb.de/', 'Bundeslebensmittelschlüssel 4.0 (Max Rubner-Institut, CC BY 4.0)'), ' und ', a('https://de.openfoodfacts.org/', 'Open Food Facts (ODbL)'));
  }

  // Menge wählen. entry gesetzt = vorhandenen Eintrag ändern
  function openAmount(f, ctx, entry) {
    const w = sheet(entry ? 'Eintrag ändern' : 'Wie viel?');
    const amount = el('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: entry ? Number(entry.amount) : r1(f.amount || 100), 'aria-label': 'Menge' });
    const meal = el('select', {}, MEALS.map(([v, l]) => el('option', { value: v }, l)));
    meal.value = entry ? entry.meal : ctx.meal || mealNow();
    const out = el('div', { class: 'es-calc' }), err = el('p', { class: 'err' });
    const calc = () => {
      const k = num(amount.value) / 100;
      return { kcal: r1(f.kcal * k), protein: r1(f.protein * k), carbs: r1(f.carbs * k), fat: r1(f.fat * k) };
    };
    const paint = () => {
      const c = calc();
      out.replaceChildren(el('b', {}, fmt(c.kcal) + ' kcal'), el('span', {}, fmt1(c.protein) + ' g Eiweiß · ' + fmt1(c.carbs) + ' g Kohlenhydrate · ' + fmt1(c.fat) + ' g Fett'));
    };
    amount.addEventListener('input', paint);
    const save = el('button', { class: 'btn', type: 'submit' }, entry ? 'Speichern' : 'Eintragen');
    w.body.append(el('form', { novalidate: true, onsubmit: async e => {
      e.preventDefault();
      const a = num(amount.value);
      if (!(a > 0) || a > 10000) { err.textContent = 'Bitte eine Menge zwischen 0 und 10.000 eingeben.'; return; }
      save.disabled = true;
      try {
        await saveEntry(Object.assign({ day: entry ? entry.day : ctx.day, meal: meal.value, name: f.name.slice(0, 200), amount: a, unit: f.unit }, calc()), entry && entry.id);
        w.close();
        app().toast(entry ? 'Gespeichert ✓' : 'Eingetragen ✓');
      } catch (x) { err.textContent = x.message || String(x); save.disabled = false; }
    } },
      el('p', { class: 'es-name' }, f.name),
      el('div', { class: 'two' },
        el('label', { class: 'field' }, el('span', {}, 'Menge in ' + f.unit), amount),
        el('label', { class: 'field' }, el('span', {}, 'Mahlzeit'), meal)),
      out, err,
      el('div', { class: 'modal-actions' }, save,
        el('button', { class: 'ghost', type: 'button', onclick: w.close }, 'Abbrechen'), el('span', { class: 'spacer' }),
        entry ? el('button', { class: 'btn danger', type: 'button', onclick: async () => {
          if (!confirm('Eintrag löschen?')) return;
          try { await removeEntry(entry.id); w.close(); } catch (x) { err.textContent = x.message || String(x); }
        } }, 'Löschen') : null)));
    paint();
    if (!touch()) { amount.focus(); amount.select(); }
  }
  function editEntry(r) {
    const k = 100 / r.amount;
    openAmount({ name: r.name, unit: r.unit, kcal: r.kcal * k, protein: r.protein * k, carbs: r.carbs * k, fat: r.fat * k }, null, r);
  }

  function openOwn(ctx, start) {
    app().openModal({
      title: 'Selbst eingeben',
      saveLabel: 'Weiter zur Menge',
      fields: [
        { key: 'name', label: 'Lebensmittel', value: (start && start.name) || '', required: true },
        { key: 'kcal', label: 'Kalorien je 100 g oder ml', type: 'number', min: 0, step: 'any', pair: true },
        { key: 'protein', label: 'Eiweiß (g)', type: 'number', min: 0, step: 'any' },
        { key: 'carbs', label: 'Kohlenhydrate (g)', type: 'number', min: 0, step: 'any', pair: true },
        { key: 'fat', label: 'Fett (g)', type: 'number', min: 0, step: 'any' },
        { key: 'unit', label: 'Einheit', type: 'select', value: 'g', options: [['g', 'Gramm'], ['ml', 'Milliliter']] }
      ],
      onSave: async v => {
        if (v.kcal == null || v.kcal < 0 || v.kcal > 1000) return 'Bitte die Kalorien je 100 g oder ml eingeben (0 bis 1000).';
        if ([v.protein, v.carbs, v.fat].some(x => x != null && (x < 0 || x > 100))) return 'Eiweiß, Kohlenhydrate und Fett liegen je 100 g zwischen 0 und 100.';
        openAmount({ name: v.name, unit: v.unit, kcal: v.kcal, protein: v.protein || 0, carbs: v.carbs || 0, fat: v.fat || 0 }, ctx);
      }
    });
  }

  /* ---------- Barcode ---------- */
  async function detector() {
    // Chrome auf Android kann Barcodes selbst lesen, am PC hilft die Bibliothek im Ordner barcode/
    if ('BarcodeDetector' in window) {
      try {
        const have = await window.BarcodeDetector.getSupportedFormats();
        if (have.includes('ean_13')) return new window.BarcodeDetector({ formats: FORMATS.filter(x => have.includes(x)) });
      } catch (e) { /* dann die Bibliothek */ }
    }
    if (!window.BarcodeDetectionAPI) {
      await new Promise((ok, no) => {
        const s = el('script', { src: 'barcode/barcode-detector.js', onload: ok, onerror: () => { s.remove(); no(new Error('Bibliothek nicht erreichbar')); } });
        document.head.append(s);
      });
      window.BarcodeDetectionAPI.prepareZXingModule({ overrides: { locateFile: (f, dir) => f.endsWith('.wasm') ? 'barcode/' + f : dir + f } });
    }
    return new window.BarcodeDetectionAPI.BarcodeDetector({ formats: FORMATS });
  }
  function openScan(ctx) {
    let stream = null;
    const stop = () => { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; };
    const w = sheet('Barcode scannen', stop);
    const video = el('video', { playsinline: true, muted: true, class: 'hidden' });
    video.muted = true;
    const box = el('div', { class: 'es-cam hidden' }, video, el('i'));
    const note = el('p', { class: 'hint', 'aria-live': 'polite' }, 'Kamera startet …');
    const code = el('input', { type: 'text', inputmode: 'numeric', placeholder: 'Nummer unter dem Barcode', 'aria-label': 'Nummer unter dem Barcode' });
    let busy = false;
    async function look(c) {
      if (busy) return;
      busy = true;
      note.textContent = 'Suche Produkt ' + c + ' …';
      try {
        const r = await byBarcode(c);
        if (!w.isOpen()) return;
        if (r.food) { w.close(); openAmount(r.food, ctx); return; }
        note.replaceChildren(r.found ? 'Zu diesem Produkt fehlen die Kalorien. ' : 'Dieses Produkt ist nicht in der Datenbank. ',
          el('button', { type: 'button', class: 'link', onclick: () => { w.close(); openOwn(ctx, { name: r.name || '' }); } }, 'Selbst eingeben'));
      } catch (e) {
        note.textContent = e instanceof TypeError ? 'Keine Verbindung zu Open Food Facts.' : e.message;
      }
      busy = false;
    }
    w.body.append(box, note, el('form', { class: 'es-search', onsubmit: e => {
      e.preventDefault();
      const c = code.value.replace(/\D/g, '');
      if (c.length < 8 || c.length > 14) { note.textContent = 'Die Nummer hat 8 bis 14 Ziffern.'; return; }
      look(c);
    } }, code, el('button', { class: 'btn', type: 'submit' }, 'Suchen')),
      el('button', { type: 'button', class: 'ghost es-wide', onclick: () => { w.close(); openAdd(ctx.meal); } }, 'Zurück zur Suche'));

    (async () => {
      let s;
      try {
        s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      } catch (e) {
        note.textContent = 'Die Kamera ist nicht verfügbar. Erlaube den Zugriff oder tippe die Nummer unter dem Barcode ein.';
        return;
      }
      if (!w.isOpen()) { s.getTracks().forEach(t => t.stop()); return; }
      stream = s;
      video.srcObject = s;
      box.classList.remove('hidden'); video.classList.remove('hidden');
      let det;
      try { await video.play(); det = await detector(); } catch (e) {
        console.warn('Barcode', e);
        note.textContent = 'Der Scanner lässt sich nicht laden. Tippe die Nummer unter dem Barcode ein.';
        return;
      }
      if (!busy) note.textContent = 'Halte den Barcode in den Rahmen.';
      let last = '';
      while (w.isOpen()) {
        if (!busy && video.readyState >= 2) {
          let hit = null;
          try { hit = (await det.detect(video))[0]; } catch (e) { /* nächstes Bild */ }
          // Erst wenn zwei Bilder dieselbe Nummer liefern, sonst rutschen Lesefehler durch
          if (hit && w.isOpen()) {
            if (hit.rawValue === last && hit.rawValue !== look.done) { look.done = hit.rawValue; look(hit.rawValue); }
            last = hit.rawValue;
          }
        }
        await new Promise(r => setTimeout(r, 180));
      }
    })();
  }

  /* ---------- Eingabe per KI (ai.js) ----------
     Die KI liefert Suchbegriffe, Menge und geschätzte Nährwerte. Hier wird das Lebensmittel gesucht, das am besten
     zur Schätzung passt. So gewinnt z. B. „gekocht“ gegen „roh“. Passt nichts, gilt die Schätzung selbst. */
  function distance(f, g) {
    return Math.abs(f.kcal - g.kcal) / Math.max(g.kcal, 40) + (Math.abs(f.protein - g.protein) + Math.abs(f.carbs - g.carbs) + Math.abs(f.fat - g.fat)) / 100;
  }
  async function aiFoods(list) {
    if (!F.loaded) await load();
    let all = [];
    try { all = await foods(); } catch (e) { console.warn('Lebensmittelliste', e); }
    const old = recent();
    let online = 6; // Open Food Facts erlaubt 10 Suchen pro Minute
    return Promise.all(list.map(async x => {
      const guess = { name: String(x.name || 'Lebensmittel').slice(0, 200), unit: x.unit === 'ml' ? 'ml' : 'g', kcal: Math.max(0, num(x.kcal)), protein: Math.max(0, num(x.protein)), carbs: Math.max(0, num(x.carbs)), fat: Math.max(0, num(x.fat)), guess: true };
      const queries = (x.queries || []).map(q => String(q).trim()).filter(q => q.length > 1).slice(0, 3);
      if (!queries.length) queries.push(guess.name);
      const found = [];
      // Jedes Wort im Namen, nach dem niemand gefragt hat, kostet etwas: „Biscoff Creme“ soll nicht bei Schokolade mit Biscoff landen
      const asked = norm(queries.concat(guess.name).join(' '));
      const extra = f => f.n.split(/[^a-z0-9]+/).filter(w => w.length > 2 && !asked.includes(w)).length;
      const take = (hits, bonus) => hits.forEach((f, i) => found.push({ f, score: distance(f, guess) + extra(f) * .05 + i * .01 + bonus }));
      queries.forEach((q, i) => { take(rank(old, q).slice(0, 5), i * .05 - .1); if (!x.branded) take(rank(all, q).slice(0, 15), i * .05); });
      if (x.branded) {
        const ask = [...new Set([queries[0], queries[queries.length - 1]])].filter(() => online-- > 0);
        await Promise.all(ask.map(async (q, i) => {
          try { take(await byText(q), i * .05); } catch (e) { console.warn('Open Food Facts', e); }
        }));
        if (!found.length) queries.forEach((q, i) => take(rank(all, q).slice(0, 15), i * .05 + .1));
      }
      found.sort((a, b) => a.score - b.score);
      const seen = new Set(), options = [];
      for (const { f } of found) {
        const key = f.name + '|' + Math.round(f.kcal);
        if (!seen.has(key) && options.length < 8) { seen.add(key); options.push(f); }
      }
      const fits = found.length && Math.abs(found[0].f.kcal - guess.kcal) <= Math.max(20, guess.kcal * .35);
      if (fits) options.push(guess); else options.unshift(guess);
      return {
        options, food: options[0], amount: r1(num(x.amount)) || 100, known: !!x.amount_known, portion: String(x.portion || '').slice(0, 40),
        meal: MEALS.some(m => m[0] === x.meal) ? x.meal : mealNow(), day: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : app().todayS()
      };
    }));
  }
  const aiValues = x => {
    const k = x.amount / 100, f = x.food;
    return { kcal: r1(f.kcal * k), protein: r1(f.protein * k), carbs: r1(f.carbs * k), fat: r1(f.fat * k) };
  };
  function aiLine(x) {
    const pick = el('select', { class: 'es-ai-food', 'aria-label': 'Lebensmittel', onchange: () => { x.food = x.options[pick.value]; paint(); } },
      x.options.map((f, i) => el('option', { value: i }, f.name + (f.guess ? ' (geschätzt)' : '') + ', ' + fmt(f.kcal) + ' kcal/100 ' + f.unit)));
    const amount = el('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: x.amount, 'aria-label': 'Menge', oninput: () => { x.amount = num(amount.value); x.known = true; paint(); } });
    const meal = el('select', { 'aria-label': 'Mahlzeit', onchange: () => { x.meal = meal.value; } }, MEALS.map(([v, l]) => el('option', { value: v }, l)));
    meal.value = x.meal;
    const unit = el('span', {}), sum = el('b', {}), note = el('small', {});
    function paint() {
      unit.textContent = x.food.unit;
      sum.textContent = fmt(aiValues(x).kcal) + ' kcal';
      note.textContent = [x.day !== app().todayS() ? dayName(x.day) : '', x.portion, x.known ? '' : 'Menge geschätzt', x.food.guess ? 'Nährwerte geschätzt, nicht in der Datenbank gefunden' : ''].filter(Boolean).join(' · ');
    }
    paint();
    return el('div', { class: 'ai-txt es-ai' }, el('div', { class: 'es-ai-row' }, el('span', { class: 'es-ai-tag' }, '🍎 Essen'), sum), pick,
      el('div', { class: 'es-ai-row' }, amount, unit, meal), note);
  }
  const aiCheck = x => x.amount > 0 && x.amount <= 10000 ? '' : 'Bitte bei „' + x.food.name + '“ eine Menge zwischen 0 und 10.000 eingeben.';
  const aiSave = x => saveEntry(Object.assign({ day: x.day, meal: x.meal, name: x.food.name.slice(0, 200), amount: x.amount, unit: x.food.unit }, aiValues(x)));

  /* ---------- Anzeige ---------- */
  function sums(list) {
    return list.reduce((a, r) => ({ kcal: a.kcal + Number(r.kcal), protein: a.protein + Number(r.protein), carbs: a.carbs + Number(r.carbs), fat: a.fat + Number(r.fat) }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
  }
  function goalText(kcal) {
    if (!F.goal) return 'kcal gegessen';
    const d = Math.round(F.goal - kcal);
    return 'von ' + fmt(F.goal) + ' kcal, ' + (d >= 0 ? 'noch ' + fmt(d) : fmt(-d) + ' darüber');
  }
  const bar = kcal => F.goal ? el('div', { class: 'progress' }, el('div', { style: 'width:' + Math.min(100, Math.round(kcal / F.goal * 100)) + '%' })) : null;
  const failNote = () => el('p', { class: 'hint' }, 'Die Einträge lassen sich gerade nicht laden. ', el('button', { type: 'button', class: 'link', onclick: load }, 'Noch einmal versuchen'));

  function view() {
    refresh();
    const day = curDay();
    if (F.loaded) setTimeout(() => loadDay(day), 0);
    const list = F.rows.filter(r => r.day === day).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const s = sums(list);
    const go = n => { const d = shift(day, n); F.day = d === app().todayS() ? null : d; app().render(); };
    const wait = !F.loaded;
    return el('div', { class: 'es' },
      el('section', { class: 'card' },
        el('div', { class: 'es-day' },
          el('button', { class: 'ghost nav-btn', 'aria-label': 'Voriger Tag', onclick: () => go(-1) }, icon('left', 16)),
          el('h2', {}, dayName(day)),
          el('button', { class: 'ghost nav-btn', 'aria-label': 'Nächster Tag', onclick: () => go(1) }, icon('right', 16)),
          el('span', { class: 'spacer' }),
          el('button', { class: 'ghost small', disabled: wait, onclick: editGoal }, F.goal ? 'Ziel ändern' : 'Tagesziel setzen')),
        wait ? (F.error ? failNote() : el('p', { class: 'hint' }, 'Lade …')) : [
          el('div', { class: 'es-sum' }, el('b', {}, fmt(s.kcal)), el('span', {}, goalText(s.kcal))),
          bar(s.kcal),
          el('div', { class: 'big-stats es-macros' }, [['protein', 'Eiweiß'], ['carbs', 'Kohlenhydrate'], ['fat', 'Fett']].map(([k, l]) =>
            el('div', {}, el('b', {}, fmt(s[k]) + ' g'), el('span', {}, l))))]),
      wait ? null : MEALS.map(([id, label]) => {
        const rows = list.filter(r => r.meal === id);
        return el('section', { class: 'card' },
          el('div', { class: 'card-head' }, el('h2', {}, label),
            rows.length ? el('span', { class: 'es-mealsum' }, fmt(sums(rows).kcal) + ' kcal') : null,
            el('button', { class: 'btn small', 'aria-label': label + ': Essen eintragen', onclick: () => openAdd(id) }, icon('plus', 15), 'Eintragen')),
          rows.length ? rows.map(r => el('div', { class: 'row' },
            el('div', { class: 'grow', onclick: () => editEntry(r) }, el('div', { class: 'title' }, r.name), el('div', { class: 'meta' }, el('span', {}, fmt1(r.amount) + ' ' + r.unit))),
            el('div', { class: 'time' }, fmt(r.kcal) + ' kcal'))) : el('p', { class: 'hint' }, 'Noch nichts eingetragen.'));
      }));
  }
  function tile() {
    refresh();
    const t = app().todayS();
    const s = sums(F.rows.filter(r => r.day === t));
    return el('section', { class: 'tile es-tile' },
      el('div', { class: 'tile-head' }, icon('essen', 15), el('span', {}, 'Essen'),
        el('a', { class: 'tile-link', href: '#essen', onclick: () => { F.day = null; } }, 'Öffnen'),
        F.loaded ? el('button', { class: 'tile-add', title: 'Essen eintragen', 'aria-label': 'Essen eintragen', onclick: () => { F.day = null; openAdd(mealNow()); } }, icon('plus', 16)) : null),
      !F.loaded ? (F.error ? failNote() : el('p', { class: 'hint' }, 'Lade …'))
        : [el('div', { class: 'es-sum' }, el('b', {}, fmt(s.kcal)), el('span', {}, goalText(s.kcal))), bar(s.kcal)]);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && app() && app().S.user && F.loaded) load(); });

  // Für den Tages-Score in gesundheit.js: null, solange die Einträge noch nicht geladen sind
  const today = () => F.loaded ? { kcal: sums(F.rows.filter(r => r.day === app().todayS())).kcal, goal: F.goal } : null;

  window.OrganizerEssen = { view, tile, today, aiFoods, aiLine, aiCheck, aiSave };
})();
