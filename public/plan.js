// The weekly plan: staples with quantities, the split into an AH delivery cart and a Vomar run list,
// the dinner strip and the spend tracker. Pure functions, used by the page, the Worker and the tests.

import { isIsoDate } from './dates.js';

// Categories in the order you walk through a Vomar store.
export const CATEGORIES = [
  ['produce', 'Produce', '🥕'],
  ['bread', 'Bread & breakfast', '🍞'],
  ['dairy', 'Dairy & eggs', '🥛'],
  ['protein', 'Meat, fish & veg protein', '🍗'],
  ['kids', 'Kids’ lunches & snacks', '🧃'],
  ['pantry', 'Pantry & bulk', '🥫'],
  ['frozen', 'Frozen', '🧊'],
  ['household', 'Household', '🧻'],
  ['other', 'Other', '🛍️'],
];
const CAT_KEYS = CATEGORIES.map((c) => c[0]);
export const SHOPS = ['ah', 'vomar'];
const PREFS = ['ah', 'vomar', 'cheapest'];

export const DEFAULT_SETTINGS = { target: 290, baseline: 350, minOrder: 50, delivery: 2 };

// A first guess of the category from the name, so new products land in a sensible group.
const GUESS = [
  // Specific names first, so "pindakaas" is not dairy and "tomatenblokjes" / "appelsap" are not produce.
  ['kids', /pindakaas|hagelslag|jam|koek|biscuit|liga|snack|drinkpak|pakje|rozijn|chips|lunch/],
  ['household', /toilet|wc|wasmiddel|afwas|vaatwas|tablet|luier|billendoek|tandpasta|shampoo|zeep|keuken|vuilniszak|schoonmaak/],
  ['frozen', /diepvries|vissticks|ijs\b|frites|pizza/],
  ['pantry', /tomatenblokjes|passata|appelsap|sinaasappelsap|appelmoes|pasta|spaghetti|macaroni|rijst|noodle|bloem|suiker|olie|saus|bonen|soep|koffie|thee|kruiden|zout|blik|pot|limonade|sap|water|cola|frisdrank/],
  ['produce', /banaan|banan|appel|peer|sinaas|mandarijn|druif|druiven|aardbei|bes|fruit|komkommer|tomaat|tomaten|paprika|wortel|ui$|uien|sla\b|broccoli|bloemkool|courgette|spinazie|aardappel|prei|champignon|avocado|citroen|kiwi|meloen|groente/],
  ['bread', /brood|bolletje|croissant|beschuit|cracker|ontbijt|muesli|cornflakes|havermout|granola/],
  ['dairy', /melk|yoghurt|yogurt|jogurt|kwark|vla|kaas|boter|room|ei$|eieren|zuivel/],
  ['protein', /kip|gehakt|vlees|worst|ham|spek|zalm|vis\b|tonijn|garnaal|tofu|tempeh|vega|burger|schnitzel|filet/],
];
export function guessCategory(name) {
  const n = String(name || '').toLowerCase();
  for (const [cat, re] of GUESS) if (re.test(n)) return cat;
  return 'other';
}

// A starter set for 2 adults + 2 kids. Prices are rough guesses per unit, meant to be edited.
// Heavy and shelf-stable things go to the AH delivery; fresh things to the Vomar run.
export const STARTER = [
  ['Bananen', 'produce', 2, 'vomar', 1.79], ['Appels', 'produce', 1, 'vomar', 2.99],
  ['Komkommer', 'produce', 2, 'vomar', 0.89], ['Tomaten', 'produce', 1, 'vomar', 1.99],
  ['Paprika', 'produce', 1, 'vomar', 2.49], ['Wortels', 'produce', 1, 'vomar', 0.99],
  ['Uien', 'produce', 1, 'vomar', 1.29], ['Broccoli', 'produce', 2, 'vomar', 1.49],
  ['Aardappelen', 'produce', 1, 'ah', 2.99],
  ['Volkorenbrood', 'bread', 4, 'vomar', 2.09],
  ['Melk', 'dairy', 6, 'ah', 1.19], ['Yoghurt', 'dairy', 2, 'vomar', 1.59],
  ['Kaas', 'dairy', 1, 'cheapest', 6.49], ['Eieren', 'dairy', 1, 'vomar', 3.29],
  ['Roomboter', 'dairy', 1, 'cheapest', 2.79],
  ['Kipfilet', 'protein', 2, 'cheapest', 5.49], ['Gehakt', 'protein', 2, 'cheapest', 4.49],
  ['Zalm', 'protein', 1, 'cheapest', 6.99],
  ['Hagelslag', 'kids', 1, 'cheapest', 2.49], ['Pindakaas', 'kids', 1, 'cheapest', 2.99],
  ['Koekjes', 'kids', 2, 'cheapest', 1.69], ['Drinkpakjes', 'kids', 1, 'ah', 2.49],
  ['Pasta', 'pantry', 2, 'ah', 1.29], ['Rijst', 'pantry', 1, 'ah', 2.29],
  ['Tomatenblokjes', 'pantry', 2, 'ah', 0.79], ['Koffie', 'pantry', 1, 'ah', 6.99],
  ['Diepvriesgroente', 'frozen', 2, 'ah', 1.79],
  ['Toiletpapier', 'household', 1, 'ah', 5.99], ['Afwasmiddel', 'household', 1, 'ah', 1.99],
  ['Wasmiddel', 'household', 1, 'ah', 8.99],
].map(([name, cat, qty, store, price]) => ({
  name, cat, qty, store, price, stockUp: ['pantry', 'household', 'frozen', 'kids'].includes(cat),
}));

// ---------- reading numbers ----------

// "€ 2,49", "2.49", "2,-" -> 2.49. null when there is no price.
export function parseEuro(text) {
  const m = /(\d+)(?:[.,](\d{1,2}|-))?/.exec(String(text ?? '').replace(/\s/g, ''));
  if (!m) return null;
  const cents = m[2] && m[2] !== '-' ? m[2].padEnd(2, '0') : '00';
  const n = Number(m[1] + '.' + cents);
  return Number.isFinite(n) ? n : null;
}

// What share of the normal price you pay with this actie, roughly. 1 = no known discount.
// "N voor" needs the normal unit price; without it the factor stays 1.
export function dealFactor(text, normalPrice) {
  const t = String(text || '').toLowerCase();
  if (/1\s*\+\s*1/.test(t)) return 0.5;
  if (/2\s*\+\s*1/.test(t)) return 2 / 3;
  if (/2e\s*halve|2de\s*halve|tweede\s*halve/.test(t)) return 0.75;
  if (/halve\s*prijs/.test(t)) return 0.5;
  const pct = /(\d{1,2})\s*%/.exec(t);
  if (pct) return 1 - Number(pct[1]) / 100;
  const multi = /(\d+)\s*voor\s*€?\s*(\d+(?:[.,]\d{1,2})?)/.exec(t);
  if (multi && typeof normalPrice === 'number' && normalPrice > 0) {
    const n = Number(multi[1]);
    const total = Number(multi[2].replace(',', '.'));
    if (n > 1 && total > 0) return Math.min(1, Math.round((total / n / normalPrice) * 1000) / 1000);
  }
  return 1;
}

// A deal worth buying extra of: 1+1, 2+1, 2e halve prijs, halve prijs, N voor, or 25% off or more.
export const isStockUpDeal = (deal) => {
  const text = deal && deal.deal;
  return dealFactor(text) <= 0.75 || /\d+\s*voor\s/.test(String(text || '').toLowerCase());
};

// ---------- dates ----------

function amsterdamParts(now) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { iso: `${p.year}-${p.month}-${p.day}`, weekday: p.weekday };
}

// The Monday of the week being planned. On Sunday you plan the week that starts tomorrow.
export function weekStart(now = new Date()) {
  const { iso, weekday } = amsterdamParts(now);
  const back = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: -1 }[weekday] ?? 0;
  return new Date(Date.parse(iso) - back * 86_400_000).toISOString().slice(0, 10);
}

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ---------- cleaning (also used by the Worker before saving) ----------

const text = (v, max = 80) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const num = (v, min, max, fallback) => {
  const n = typeof v === 'string' ? parseEuro(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 100) / 100 : fallback;
};
const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

export const emptyWeek = (start) => ({ start, dinners: DAYS.map(() => ''), extra: [], moved: {}, skip: [], checked: [] });

export function cleanStaple(raw, name = '') {
  return {
    cat: pick(raw?.cat, CAT_KEYS, guessCategory(name)),
    qty: num(raw?.qty, 0, 50, 1),
    store: pick(raw?.store, PREFS, 'cheapest'),
    price: num(raw?.price, 0, 500, null),
    stockUp: Boolean(raw?.stockUp),
  };
}

export function cleanPlan(raw, now = new Date()) {
  const plan = raw && typeof raw === 'object' ? raw : {};
  const staples = {};
  for (const [key, value] of Object.entries(plan.staples && typeof plan.staples === 'object' ? plan.staples : {}).slice(0, 300)) {
    const k = text(key).toLowerCase();
    if (k) staples[k] = cleanStaple(value, k);
  }
  const w = plan.week && typeof plan.week === 'object' ? plan.week : {};
  const start = isIsoDate(w.start) ? w.start : weekStart(now);
  const strings = (a, n, max = 80) => [...new Set((Array.isArray(a) ? a : []).map((s) => text(s, max).toLowerCase()).filter(Boolean))].slice(0, n);
  const moved = {};
  for (const [k, v] of Object.entries(w.moved && typeof w.moved === 'object' ? w.moved : {}).slice(0, 300)) {
    const key = text(k, 90).toLowerCase();
    if (key && SHOPS.includes(v)) moved[key] = v;
  }
  const seenExtra = new Set();
  const extra = [];
  for (const x of Array.isArray(w.extra) ? w.extra : []) {
    const name = text(x?.name);
    if (!name || seenExtra.has(name.toLowerCase())) continue;
    seenExtra.add(name.toLowerCase());
    extra.push({ name, qty: num(x?.qty, 0, 50, 1), store: pick(x?.store, SHOPS, 'vomar'), cat: pick(x?.cat, CAT_KEYS, guessCategory(name)), price: num(x?.price, 0, 500, null), meal: text(x?.meal) });
    if (extra.length >= 100) break;
  }
  const week = {
    start,
    dinners: DAYS.map((_, i) => text(Array.isArray(w.dinners) ? w.dinners[i] : '')),
    extra,
    moved,
    skip: strings(w.skip, 300),
    checked: strings(w.checked, 500, 90),
  };
  const s = plan.settings && typeof plan.settings === 'object' ? plan.settings : {};
  const settings = {
    target: num(s.target, 0, 2000, DEFAULT_SETTINGS.target),
    baseline: num(s.baseline, 0, 2000, DEFAULT_SETTINGS.baseline),
    minOrder: num(s.minOrder, 0, 500, DEFAULT_SETTINGS.minOrder),
    delivery: num(s.delivery, 0, 50, DEFAULT_SETTINGS.delivery),
  };
  const byWeek = new Map();
  for (const e of Array.isArray(plan.spend) ? plan.spend : []) {
    if (!isIsoDate(e?.week)) continue;
    byWeek.set(e.week, { week: e.week, ah: num(e.ah, 0, 5000, 0), vomar: num(e.vomar, 0, 5000, 0), other: num(e.other, 0, 5000, 0) });
  }
  const spend = [...byWeek.values()].sort((a, b) => (a.week < b.week ? 1 : -1)).slice(0, 104);
  return { staples, week, settings, spend };
}

// ---------- the split ----------

// Best actie per store for every list item: { kipfilet: { ah: deal, vomar: deal } }. Lower factor wins.
export function bestDeals(found, deals) {
  const out = {};
  for (const m of found || []) {
    const d = deals[m.deal];
    if (!d || !SHOPS.includes(d.store)) continue;
    const k = String(m.item).toLowerCase();
    const slot = (out[k] = out[k] || {});
    const before = slot[d.store];
    if (!before || dealFactor(d.deal) < dealFactor(before.deal)) slot[d.store] = d;
  }
  return out;
}

// Where an item goes when it says "cheapest": the store with the better actie, otherwise Vomar (usually a bit cheaper).
function cheapestStore(best, price) {
  const a = best?.ah ? dealFactor(best.ah.deal, price) : 1;
  const v = best?.vomar ? dealFactor(best.vomar.deal, price) : 1;
  if (best?.ah && a < v) return 'ah';
  return 'vomar';
}

// The week's two lists. Every line: { key, name, qty, cat, store, price (per unit or null), deal, otherDeal, est, stockUp, extra }.
export function splitWeek(products, plan, best = {}) {
  const lines = [];
  const skip = new Set(plan.week.skip);
  for (const name of products || []) {
    const key = name.toLowerCase();
    const st = plan.staples[key] || cleanStaple(null, name);
    if (!st.qty || skip.has(key)) continue;
    const b = best[key] || {};
    const store = plan.week.moved[key] || (st.store === 'cheapest' ? cheapestStore(b, st.price) : st.store);
    lines.push(line({ key, name, qty: st.qty, cat: st.cat, price: st.price, store, b, stockUp: st.stockUp, extra: false }));
  }
  for (const x of plan.week.extra) {
    const key = 'x:' + x.name.toLowerCase();
    if (skip.has(key)) continue;
    const b = best[x.name.toLowerCase()] || {};
    lines.push(line({ key, name: x.name, qty: x.qty || 1, cat: x.cat, price: x.price, store: plan.week.moved[key] || x.store, b, stockUp: false, extra: true, meal: x.meal }));
  }
  const order = (l) => CAT_KEYS.indexOf(l.cat);
  lines.sort((p, q) => order(p) - order(q) || p.name.localeCompare(q.name));
  return { ah: lines.filter((l) => l.store === 'ah'), vomar: lines.filter((l) => l.store === 'vomar') };
}

function line({ key, name, qty, cat, price, store, b, stockUp, extra, meal }) {
  const deal = b[store] || null;
  const other = b[store === 'ah' ? 'vomar' : 'ah'] || null;
  const est = price == null ? null : Math.round(price * qty * dealFactor(deal && deal.deal, price) * 100) / 100;
  return { key, name, qty, cat, store, price, deal, otherDeal: other, est, stockUp: stockUp && Boolean(deal) && isStockUpDeal(deal), extra, meal: meal || '' };
}

export function totals(lines) {
  let sum = 0;
  let unknown = 0;
  for (const l of lines) if (l.est == null) unknown++; else sum += l.est;
  return { sum: Math.round(sum * 100) / 100, unknown };
}

// The AH cart as plain text, for pasting into a shopping bot or a note.
export function cartText(lines, title = 'AH order') {
  return [title + ':', ...lines.map((l) => `- ${l.qty}× ${l.name}${l.deal ? ` (Bonus: ${l.deal.name}, ${l.deal.deal || l.deal.price})` : ''}`)].join('\n');
}

export const euro = (n) => '€' + (Number(n) || 0).toFixed(2).replace('.', ',');
