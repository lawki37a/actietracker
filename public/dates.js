// Date helpers shared by the daily check and the page.
// Kept in public/ so the browser can hide expired acties without a second copy of the rules.

export function isoDateInAmsterdam(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(now);
}

const MONTH_PREFIXES = { jan: 1, feb: 2, mrt: 3, maa: 3, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dec: 12 };

const pad = (n) => String(n).padStart(2, '0');

// True for a real calendar day written as YYYY-MM-DD.
export function isIsoDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function isoFromParts(year, month, day) {
  const iso = `${year}-${pad(month)}-${pad(day)}`;
  return isIsoDate(iso) ? iso : null;
}

function withYearRollover(month, day, now) {
  const today = isoDateInAmsterdam(now);
  const year = Number(today.slice(0, 4));
  const thisYear = isoFromParts(year, month, day);
  if (!thisYear) return null;
  // An end date more than half a year back is really next year's ("5 jan" read in December).
  const limit = Date.parse(today) - 183 * 86_400_000;
  if (Date.parse(thisYear) < limit) return isoFromParts(year + 1, month, day);
  return thisYear;
}

// The last day of an actie as "2026-12-13".
// Accepts "13 dec", "24 december", "24-12-2026", "24/12/2026" and "24-12".
// Impossible days such as "31 feb" or "32 dec" return null.
export function untilIso(until, now = new Date()) {
  const raw = String(until || '').trim();
  if (!raw) return null;

  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (iso) return isoFromParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const numeric = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2}|\d{4}))?$/.exec(raw);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    if (numeric[3]) {
      const year = numeric[3].length === 2 ? 2000 + Number(numeric[3]) : Number(numeric[3]);
      return isoFromParts(year, month, day);
    }
    return withYearRollover(month, day, now);
  }

  const named = /(\d{1,2})\s*([a-zA-Z]{3,})/.exec(raw);
  const month = named && MONTH_PREFIXES[named[2].slice(0, 3).toLowerCase()];
  if (!named || !month) return null;
  return withYearRollover(month, Number(named[1]), now);
}

// True when the actie has an end date that is before today. Unreadable end dates are not treated as expired.
export function dealExpired(deal, now = new Date()) {
  const end = untilIso(deal?.until, now);
  return end !== null && end < isoDateInAmsterdam(now);
}
