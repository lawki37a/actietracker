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

// True when every word of the product appears in the name of the actie ("magere yoghurt" fits "Dirk magere jogurt 1 l").
export function dealMatchesItem(deal, item) {
  const need = words(item);
  if (!need.length) return false;
  const name = canon(deal && deal.name);
  return need.every((w) => name.includes(w));
}

// Indexes of the deals that match one product.
export function liveMatches(deals, products) {
  const out = [];
  for (const item of products || []) {
    deals.forEach((d, i) => { if (dealMatchesItem(d, item)) out.push({ item, deal: i }); });
  }
  return out;
}
