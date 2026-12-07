// Small helpers for the daily folder check. No external packages.

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€',
  eacute: 'é', egrave: 'è', euml: 'ë', iuml: 'ï', ouml: 'ö', uuml: 'ü', ccedil: 'ç',
};

function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : ' ';
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

// Turn a web page into plain readable text (roughly what a person would see).
export function htmlToText(html) {
  let s = String(html);
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, ' ');
  // Keep image descriptions: they often hold the product name.
  s = s.replace(/<img\b[^>]*?\balt\s*=\s*"([^"]*)"[^>]*>/gi, ' $1 ');
  s = s.replace(/<\/(p|div|li|h[1-6]|tr|section|article|a|span)>|<br\s*\/?>/gi, '\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  s = s.replace(/[ \t\f\v ]+/g, ' ');
  s = s.replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n');
  return s.trim();
}

// Some sites ship their data inside the page as JSON instead of visible text.
export function embeddedData(html, limit = 250_000) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  let size = 0;
  while ((m = re.exec(String(html)))) {
    const attrs = m[1];
    const body = m[2].trim();
    const looksLikeData =
      /type\s*=\s*"application\/(ld\+)?json"/i.test(attrs) ||
      /__NUXT__|__NEXT_DATA__|__next_f|__INITIAL_STATE__|__APOLLO_STATE__/.test(body.slice(0, 400)) ||
      /id\s*=\s*"__(NUXT|NEXT)_DATA__"/i.test(attrs);
    if (!looksLikeData || body.length < 200) continue;
    out.push(body);
    size += body.length;
    if (size >= limit) break;
  }
  return out.join('\n').slice(0, limit);
}

// Parse JSON from a model answer, even if it is wrapped in ``` fences or extra words.
export function parseJsonLoose(text) {
  const raw = String(text ?? '').trim();
  try {
    return JSON.parse(raw);
  } catch {}
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {}
  }
  const first = raw.search(/[{[]/);
  const last = Math.max(raw.lastIndexOf('}'), raw.lastIndexOf(']'));
  if (first !== -1 && last > first) {
    try {
      return JSON.parse(raw.slice(first, last + 1));
    } catch {}
  }
  throw new Error('Model answer was not valid JSON.');
}

const str = (v, max = 160) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

const MAX_DEALS_PER_STORE = 600;

// Keep only well-formed deals and attach the store.
export function cleanDeals(input, store) {
  const list = Array.isArray(input) ? input : Array.isArray(input?.deals) ? input.deals : [];
  const seen = new Set();
  const out = [];
  for (const d of list) {
    if (!d || typeof d !== 'object') continue;
    const deal = {
      store,
      name: str(d.name),
      deal: str(d.deal, 80),
      price: str(d.price, 40),
      from: str(d.from, 20),
      until: str(d.until, 20),
    };
    if (!deal.name || (!deal.deal && !deal.price)) continue;
    const key = (deal.name + '|' + deal.deal + '|' + deal.price).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(deal);
    if (out.length >= MAX_DEALS_PER_STORE) break;
  }
  return out;
}

// Stable identity of a match, used to detect which matches are new since the last run.
export const matchKey = (item, deal) =>
  [item, deal.store, deal.name, deal.deal, deal.price].join('|').toLowerCase();

// Validate the model's matching answer against the real list and the real deals.
export function cleanMatching(answer, deals, list) {
  const allowed = new Map([...(list.products || []), ...(list.meals || [])].map((i) => [i.toLowerCase(), i]));
  const validIndex = (i) => Number.isInteger(i) && i >= 0 && i < deals.length;

  const matches = [];
  const seen = new Set();
  for (const m of Array.isArray(answer?.matches) ? answer.matches : []) {
    const item = allowed.get(str(m?.item).toLowerCase());
    if (!item || !validIndex(m?.deal)) continue;
    const key = item + '|' + m.deal;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push({ item, deal: m.deal });
  }

  const meals = [];
  for (const meal of Array.isArray(answer?.meals) ? answer.meals : []) {
    const title = str(meal?.title, 80);
    if (!title) continue;
    const uses = [...new Set((Array.isArray(meal?.uses) ? meal.uses : []).filter(validIndex))].slice(0, 8);
    meals.push({ title, why: str(meal?.why, 240), uses });
    if (meals.length >= 6) break;
  }
  return { matches, meals };
}

export function newMatches(matches, deals, previousResults) {
  const before = new Set(
    (previousResults?.matches || [])
      .map((m) => {
        const d = previousResults?.deals?.[m.deal];
        return d ? matchKey(m.item, d) : null;
      })
      .filter(Boolean),
  );
  return matches.filter((m) => !before.has(matchKey(m.item, deals[m.deal])));
}

export function todayInAmsterdam(now = new Date()) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(now);
}

// "2026-12-07" in Amsterdam time, used to compare with the dates in store data.
export function isoDateInAmsterdam(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(now);
}

const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
// "2026-12-07" -> "7 dec"
export function shortDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : '';
}

// Month names as stores and Gemini write them ("13 dec", "13 december", "13 mrt", "13 mar").
const MONTH_PREFIXES = { jan: 1, feb: 2, mrt: 3, maa: 3, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dec: 12 };

// The last day of an actie as "2026-12-13", from text like "13 dec" (no year). null when it cannot be read.
export function untilIso(until, now = new Date()) {
  const m = /(\d{1,2})\s*([a-zA-Z]{3,})/.exec(String(until || ''));
  const month = m && MONTH_PREFIXES[m[2].slice(0, 3).toLowerCase()];
  if (!month) return null;
  const today = isoDateInAmsterdam(now);
  const year = Number(today.slice(0, 4));
  const iso = (y) => `${y}-${String(month).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
  // An end date more than half a year back is really next year's ("5 jan" read in December).
  const limit = Date.parse(today) - 183 * 86_400_000;
  return Date.parse(iso(year)) < limit ? iso(year + 1) : iso(year);
}

// True when the actie has an end date that is before today. Acties without a readable end date are never expired here.
export function dealExpired(deal, now = new Date()) {
  const end = untilIso(deal?.until, now);
  return end !== null && end < isoDateInAmsterdam(now);
}

const euro = (n) => (typeof n === 'number' && n > 0 ? '€ ' + n.toFixed(2).replace('.', ',') : '');

// Albert Heijn's app data already has clean fields, so no AI is needed here.
// Many products share one actie ("Alle Coca-Cola 1.5 literflessen"): one deal per actie.
// Left out: permanent online bulk discounts, other shops (Etos, Gall & Gall) and acties outside this/next week.
export function ahDeals(products, todayIso) {
  const limit = new Date(Date.parse(todayIso) + 8 * 86_400_000).toISOString().slice(0, 10);
  const groups = new Map();
  for (const p of Array.isArray(products) ? products : []) {
    if (!p || !p.isBonus || p.isInfiniteBonus || !p.bonusSegmentId) continue;
    const name = str(p.bonusSegmentDescription).replace(/\*+$/, '').trim();
    const offer = str(p.bonusMechanism || p.discountLabels?.[0]?.defaultDescription, 80);
    if (!name || name === 'AHONLINE' || !offer || /volume voordeel/i.test(offer)) continue;
    if (p.promotionType && !['NATIONAL', 'AHONLINE'].includes(p.promotionType)) continue;
    const start = String(p.bonusStartDate || '');
    const end = String(p.bonusEndDate || '');
    if ((end && end < todayIso) || (start && start > limit)) continue;
    const g = groups.get(p.bonusSegmentId) || { name, offer, start, end, prices: new Set(), titles: new Set() };
    if (p.isBonusPrice && p.currentPrice) g.prices.add(p.currentPrice);
    g.titles.add(str(p.title));
    groups.set(p.bonusSegmentId, g);
  }
  // Acties that are valid today first, next week's after that.
  const sorted = [...groups.values()].sort((a, b) => (a.start > todayIso) - (b.start > todayIso));
  return sorted.map((g) => ({
    name: g.name,
    deal: g.offer.toLowerCase(),
    // A price only when every product in the actie costs the same.
    price: g.prices.size === 1 && g.titles.size === 1 ? euro([...g.prices][0]) : '',
    from: shortDate(g.start),
    until: shortDate(g.end),
  }));
}

// The pages of an online folder (Publitas "spreads.json"): page number, its text layer and a picture.
export function publitasPages(spreads, host = 'https://view.publitas.com') {
  const out = [];
  for (const spread of Array.isArray(spreads) ? spreads : []) {
    for (const page of Array.isArray(spread?.pages) ? spread.pages : []) {
      const image = page?.images?.at1000 || page?.images?.at800 || page?.images?.at1200 || '';
      out.push({
        number: page?.number ?? out.length + 1,
        text: typeof page?.text === 'string' ? page.text.replace(/¤/g, '€').replace(/\n{2,}/g, '\n').trim() : '',
        image: image ? new URL(image, host).href : '',
      });
    }
  }
  return out;
}

// How many price-like bits a text holds. A page without them holds no acties (menus, recipes).
export function priceSignals(text) {
  return (String(text).match(/€|\d[,.]\d{2}\b|\d\s?\+\s?\d\s+gratis|halve prijs|% korting/gi) || []).length;
}

const dealKey = (d) => [d.store, d.name, d.deal, d.price].join('|').toLowerCase();

// Keep earlier matches and meal ideas pointing at the right acties after the list of acties changed.
export function carryOver(previousResults, deals) {
  const where = new Map(deals.map((d, i) => [dealKey(d), i]));
  const move = (i) => {
    const old = previousResults?.deals?.[i];
    return old ? where.get(dealKey(old)) : undefined;
  };
  const matches = (previousResults?.matches || [])
    .map((m) => ({ item: m.item, deal: move(m.deal) }))
    .filter((m) => typeof m.item === 'string' && m.deal !== undefined);
  const meals = (previousResults?.meals || []).map((meal) => ({
    ...meal, uses: (meal.uses || []).map(move).filter((i) => i !== undefined),
  }));
  return { matches, meals };
}
