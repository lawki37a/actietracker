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
    if (out.length >= 400) break;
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
