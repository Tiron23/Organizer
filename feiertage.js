'use strict';
/* Gesetzliche Feiertage in Hessen. Wird berechnet (kein Internet, keine Datenbank), gilt für jedes Jahr. */
(function () {
  const pad = n => String(n).padStart(2, '0');
  const cache = {};
  // Ostersonntag nach dem gregorianischen Kalender (Meeus/Jones/Butcher)
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const n = h + l - 7 * m + 114;
    return [Math.floor(n / 31), n % 31 + 1];
  }
  function year(y) {
    const [em, ed] = easter(y);
    const rel = n => { const d = new Date(y, em - 1, ed + n); return `${y}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    return {
      [`${y}-01-01`]: 'Neujahr',
      [rel(-2)]: 'Karfreitag',
      [rel(1)]: 'Ostermontag',
      [`${y}-05-01`]: 'Tag der Arbeit',
      [rel(39)]: 'Christi Himmelfahrt',
      [rel(50)]: 'Pfingstmontag',
      [rel(60)]: 'Fronleichnam',
      [`${y}-10-03`]: 'Tag der Deutschen Einheit',
      [`${y}-12-25`]: '1. Weihnachtstag',
      [`${y}-12-26`]: '2. Weihnachtstag'
    };
  }
  // Name des Feiertags für 'JJJJ-MM-TT', sonst null
  window.organizerFeiertag = function (s) {
    const y = Number(s.slice(0, 4));
    return (cache[y] || (cache[y] = year(y)))[s] || null;
  };
})();
