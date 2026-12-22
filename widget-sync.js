// Übergibt einen kleinen Schnappschuss (Termine der nächsten 7 Tage, offene Aufgaben bis in 7 Tagen)
// an das Android-Widget. Im Browser und in älteren APKs ohne Widget passiert nichts.
// Aufruf aus app.js: window.organizerWidgetSync(S.data) nach dem Laden und nach Änderungen,
// window.organizerWidgetClear() beim Abmelden.
(function () {
  const plugin = () => {
    const Cap = window.Capacitor;
    if (!Cap || !Cap.isNativePlatform || !Cap.isNativePlatform() || !Cap.Plugins) return null;
    if (!(Cap.PluginHeaders || []).some(x => x.name === 'OrganizerWidget')) return null;
    return Cap.Plugins.OrganizerWidget;
  };
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  let timer = null;
  let last = '';

  function snapshot(data) {
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const horizon = dayStart + 8 * 864e5;
    const color = {};
    (data.modules || []).forEach(m => { color[m.id] = m.color || ''; });

    const events = (data.events || [])
      .map(e => ({ e, start: new Date(e.start_at).getTime(), end: e.end_at ? new Date(e.end_at).getTime() : 0 }))
      .filter(x => x.start < horizon && Math.max(x.start, x.end) >= dayStart)
      .sort((a, b) => a.start - b.start)
      .slice(0, 40)
      .map(({ e, start, end }) => ({ title: e.title, start, end, allDay: !!e.all_day, location: e.location || '', kind: e.kind || '' }));

    const until = ymd(new Date(horizon));
    const tasks = (data.tasks || [])
      .filter(t => !t.done && t.due_date && t.due_date <= until)
      .sort((a, b) => a.due_date.localeCompare(b.due_date) || (a.priority || 2) - (b.priority || 2))
      .slice(0, 60)
      .map(t => ({ title: t.title, due: t.due_date, priority: t.priority || 2, color: color[t.module_id] || '' }));

    return JSON.stringify({ events, tasks });
  }

  window.organizerWidgetSync = function (data) {
    if (!plugin() || !data) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const json = snapshot(data);
        if (json === last) return;
        last = json;
        plugin().update({ data: json }).catch(e => console.warn('Widget', e));
      } catch (e) { console.warn('Widget', e); }
    }, 1000);
  };

  window.organizerWidgetClear = function () {
    last = '';
    const p = plugin();
    if (p) p.clear().catch(() => {});
  };
})();
