export const MIN_CALENDAR_YEAR = 2024;
export const MAX_CALENDAR_YEAR = 2037;
export const MAX_CALENDAR_DATE = `${MAX_CALENDAR_YEAR}-12-31`;

/**
 * Returns year options starting from the active year (2026+) ascending through
 * MAX_CALENDAR_YEAR (2037), followed by any earlier historical years (e.g. 2025, 2024).
 */
export function getCalendarYears(minYear = MIN_CALENDAR_YEAR, maxYear = MAX_CALENDAR_YEAR, desc = false) {
  const out = [];
  if (desc) {
    for (let y = maxYear; y >= minYear; y--) out.push(y);
    return out;
  }
  const anchor = Math.min(maxYear, Math.max(minYear, new Date().getFullYear(), 2026));
  for (let y = anchor; y <= maxYear; y++) out.push(y);
  for (let y = anchor - 1; y >= minYear; y--) out.push(y);
  return out;
}

const FIXED_UAE_HOLIDAYS = [
  ['01-01', "New Year's Day"],
  ['11-30', 'Commemoration Day'],
  ['12-02', 'UAE National Day'],
  ['12-03', 'UAE National Day (Day 2)'],
];

let _hijriFmt = null;
function getHijriParts(iso) {
  if (!_hijriFmt) {
    try {
      _hijriFmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        timeZone: 'UTC',
      });
    } catch {
      try {
        _hijriFmt = new Intl.DateTimeFormat('en-u-ca-islamic-civil', {
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
          timeZone: 'UTC',
        });
      } catch {
        return null;
      }
    }
  }
  const parts = _hijriFmt.formatToParts(new Date(`${iso}T00:00:00Z`));
  const g = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
  return { hy: g('year'), hm: g('month'), hd: g('day') };
}

const _yearCache = new Map();

/**
 * Returns UAE Official Public Holidays for a given Gregorian year (2024–2037+).
 * Fixed national days are exact; Islamic holidays follow the Umm al-Qura calendar
 * (official moon-sighting declarations in the UAE may shift ±1 day and remain editable).
 */
export function getUaeHolidaysForYear(yearInput) {
  const year = Number(yearInput);
  if (!Number.isFinite(year) || year < 2000 || year > 2100) return [];
  if (_yearCache.has(year)) return _yearCache.get(year);

  const list = [];
  const pushUnique = (date, name) => {
    if (!list.some((h) => h.date === date)) list.push({ date, name });
  };

  for (const [md, name] of FIXED_UAE_HOLIDAYS) {
    pushUnique(`${year}-${md}`, name);
  }

  for (let dt = new Date(Date.UTC(year, 0, 1)); dt.getUTCFullYear() === year; dt.setUTCDate(dt.getUTCDate() + 1)) {
    const iso = dt.toISOString().slice(0, 10);
    const hijri = getHijriParts(iso);
    if (!hijri) break;
    const { hm, hd } = hijri;
    if (hm === 1 && hd === 1) pushUnique(iso, 'Al Hijra (Islamic New Year)');
    else if (hm === 3 && hd === 12) pushUnique(iso, "Prophet Muhammad's Birthday");
    else if (hm === 7 && hd === 27) pushUnique(iso, "Isra'a Wal Mi'raj");
    else if (hm === 10 && hd === 1) pushUnique(iso, 'Eid Al Fitr (Day 1)');
    else if (hm === 10 && hd === 2) pushUnique(iso, 'Eid Al Fitr (Day 2)');
    else if (hm === 10 && hd === 3) pushUnique(iso, 'Eid Al Fitr (Day 3)');
    else if (hm === 12 && hd === 9) pushUnique(iso, 'Arafat Day (Haj)');
    else if (hm === 12 && hd === 10) pushUnique(iso, 'Eid Al Adha (Day 1)');
    else if (hm === 12 && hd === 11) pushUnique(iso, 'Eid Al Adha (Day 2)');
    else if (hm === 12 && hd === 12) pushUnique(iso, 'Eid Al Adha (Day 3)');
  }

  list.sort((a, b) => a.date.localeCompare(b.date));
  _yearCache.set(year, list);
  return list;
}
