// Temporary probe, AH only.
const h = { 'content-type': 'application/json', 'x-application': 'AHWEBSHOP', 'user-agent': 'Appie/8.22.3' };
const tok = await fetch('https://api.ah.nl/mobile-auth/v1/auth/token/anonymous', { method: 'POST', headers: h, body: JSON.stringify({ clientId: 'appie' }) });
const { access_token } = await tok.json();
const auth = { ...h, authorization: 'Bearer ' + access_token };
const weekly = (p) => p.isBonus && !p.isInfiniteBonus && p.bonusSegmentDescription && p.bonusSegmentDescription !== 'AHONLINE' && !/volume voordeel/i.test(p.bonusMechanism || '');
const q = async (qs) => {
  const res = await fetch('https://api.ah.nl/mobile-services/product/search/v2?' + qs, { headers: auth, signal: AbortSignal.timeout(40000) });
  const body = await res.text();
  try { return { status: res.status, d: JSON.parse(body) }; } catch { return { status: res.status, d: null, body }; }
};
const p0 = await q('sortOn=RELEVANCE&size=10&page=0&filters=bonus%3Dtrue');
const tax = p0.d.filters.find((f) => f.id === 'taxonomy');
console.log('taxonomy filter:', JSON.stringify({ ...tax, options: undefined }), JSON.stringify(tax.options.map((o) => [o.id, o.label, o.count])));
console.log('links', JSON.stringify(p0.d.links).slice(0, 600), 'sortOn', JSON.stringify(p0.d.sortOn).slice(0, 400), 'taxonomyNodes', JSON.stringify(p0.d.taxonomyNodes).slice(0, 600));
const id = tax.options[0].id;
for (const qs of [`size=10&page=0&filters=bonus%3Dtrue&taxonomyId=${id}`, `size=10&page=0&filters=bonus%3Dtrue%3Btaxonomy%3D${id}`, `size=10&page=0&filters=bonus%3Dtrue&filters=taxonomy%3D${id}`, `size=10&page=0&filters=bonus%3Dtrue%2Ctaxonomy%3D${id}`, `size=10&page=0&filters=bonus%3Dtrue&taxonomy=${id}`]) {
  const r = await q(qs);
  console.log(qs, '->', r.status, r.d ? JSON.stringify(r.d.page) + ' first=' + r.d.products?.[0]?.title + ' / ' + r.d.products?.[0]?.mainCategory : r.body.slice(0, 700));
}
const all = new Map();
const top = await Promise.all([0, 1, 2].map((p) => q(`sortOn=RELEVANCE&size=1000&page=${p}&filters=bonus%3Dtrue`)));
for (const r of top) for (const p of (r.d?.products || []).filter(weekly)) all.set(p.bonusSegmentId, p);
console.log('top-3000 segments', all.size);
const before = new Set(all.keys());
for (const o of tax.options) {
  let n = 0, total = '?';
  for (let page = 0; page < 3; page++) {
    const r = await q(`sortOn=RELEVANCE&size=1000&page=${page}&filters=bonus%3Dtrue&taxonomyId=${o.id}`);
    if (!r.d) { console.log('  fail', o.label, page, r.status, r.body.slice(0, 120)); break; }
    total = r.d.page?.totalElements;
    for (const p of r.d.products.filter(weekly)) { n++; all.set(p.bonusSegmentId, p); }
    if (r.d.products.length < 1000) break;
  }
  console.log(o.id, o.label, 'filterCount', o.count, 'total', total, 'weekly', n, 'segments so far', all.size);
}
const extra = [...all.values()].filter((p) => !before.has(p.bonusSegmentId));
console.log('new segments via taxonomy:', extra.length, JSON.stringify(extra.slice(0, 25).map((p) => [p.bonusSegmentDescription, p.bonusMechanism, p.bonusPeriodDescription, p.mainCategory])));
console.log('period counts', JSON.stringify([...all.values()].reduce((c, p) => { const k = p.bonusPeriodDescription + '|' + p.bonusStartDate + '|' + p.bonusEndDate + '|' + p.promotionType + '|' + p.discountType; c[k] = (c[k] || 0) + 1; return c; }, {})));
