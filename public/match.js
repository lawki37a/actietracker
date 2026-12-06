// Simple word matching that runs in the browser, so a new product shows up at once
// (the daily check only refreshes the smart matches once a day).

// Lower case, no accents, and the different spellings of yoghurt (yoghurt, yogurt, joghurt, jogurt) become one.
export function canon(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[yj]ogh?urt/g, 'yogurt');
}

const words = (text) => canon(text).split(/[^a-z0-9]+/).filter((w) => w.length >= 2);

// A word of the actie fits a word of the product when it is the same word, a plural of it,
// or a compound ending in it: "yoghurt" fits "drinkyoghurt", but "milk" does not fit "milka".
function wordFits(dealWord, itemWord) {
  if (dealWord === itemWord || dealWord.endsWith(itemWord)) return true;
  return dealWord.startsWith(itemWord) && ['s', 'en', 'jes'].includes(dealWord.slice(itemWord.length));
}

// True when every word of the product fits a word in the name of the actie ("magere yoghurt" fits "Dirk magere jogurt 1 l").
export function dealMatchesItem(deal, item) {
  const need = words(item);
  if (!need.length) return false;
  const have = words(deal && deal.name);
  return need.every((w) => have.some((h) => wordFits(h, w)));
}

// The rule to remember when someone says "this actie is not what I mean by this product".
// Yoghurt + "Optimel drinkyoghurt" -> never drinkyoghurt for Yoghurt. Otherwise: never this exact actie.
export function blockRule(deal, item) {
  const need = words(item);
  if (need.length === 1) {
    const word = words(deal && deal.name).find((h) => h !== need[0] && wordFits(h, need[0]));
    if (word) return { item, word };
  }
  return { item, name: canon(deal && deal.name).trim() };
}

export function isBlocked(deal, item, blocked) {
  const key = String(item).toLowerCase();
  const name = canon(deal && deal.name).trim();
  let have;
  return (blocked || []).some((b) => {
    if (String(b.item).toLowerCase() !== key) return false;
    if (b.name) return b.name === name;
    have = have || words(deal && deal.name);
    return Boolean(b.word) && have.includes(b.word);
  });
}

// Indexes of the deals that match one product, minus the ones the user said no to.
export function liveMatches(deals, products, blocked) {
  const out = [];
  for (const item of products || []) {
    deals.forEach((d, i) => { if (dealMatchesItem(d, item) && !isBlocked(d, item, blocked)) out.push({ item, deal: i }); });
  }
  return out;
}
