// Temporary probe: which sources answer GitHub's servers? Not part of the app.
import { htmlToText } from './lib.mjs';
const H = {
  'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 'accept-language': 'nl-NL,nl;q=0.9,en;q=0.6',
};
const get = async (u, o = {}) => {
  const res = await fetch(u, { headers: H, redirect: 'follow', signal: AbortSignal.timeout(30000), ...o });
  return { res, body: await res.text() };
};
const section = (t) => console.log('\n===== ' + t);



const base = 'https://view.publitas.com/folder-deze-week';
const first = await get(base);
const pub = first.res.url.replace(/[?#].*$/, '').replace(/\/$/, '');
section('publitas ' + pub + ' ' + first.res.status);
const html = first.body;
console.log('noscript:', [...html.matchAll(/<noscript[^>]*>([\s\S]*?)<\/noscript>/g)].map((m) => m[1].replace(/\s+/g, ' ').slice(0, 1500)).join('\n | '));
console.log('json refs:', [...new Set([...html.matchAll(/[`"'][^`"'\s]{0,120}\.json[^`"'\s]{0,80}[`"']/g)].map((m) => m[0]))].join('\n'));
console.log('search refs:', [...new Set([...html.matchAll(/.{120}(?:search\?|\/search|query=).{160}/g)].map((m) => m[0]))].slice(0, 8).join('\n'));
const data = JSON.parse((await get(pub + '/data.json')).body);
const shrink = (o, d = 0) => {
  if (typeof o === 'string') return o.slice(0, 160);
  if (Array.isArray(o)) return o.slice(0, d > 3 ? 2 : 3).map((x) => shrink(x, d + 1)).concat(o.length > 3 ? ['…' + o.length] : []);
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).filter(([k]) => !/^(sizes|branding|theme|css)/.test(k)).map(([k, v]) => [k, shrink(v, d + 1)]));
  return o;
};
console.log('data.json:', JSON.stringify(shrink(data)).slice(0, 6000));
const spreads = JSON.parse((await get(pub + '/spreads.json')).body);
console.log('spreads:', spreads.length, 'pages:', spreads.reduce((n, s) => n + s.pages.length, 0));
console.log('spread[1]:', JSON.stringify(shrink(spreads[1] || spreads[0])).slice(0, 5000));
console.log('spread keys:', [...new Set(spreads.flatMap((s) => Object.keys(s)))].join(','), '| page keys:', [...new Set(spreads.flatMap((s) => s.pages.flatMap((p) => Object.keys(p))))].join(','));
console.log('hotspot count:', spreads.reduce((n, s) => n + (s.hotspots || []).length, 0));
const hs = spreads.flatMap((s) => s.hotspots || []);
console.log('hotspot types:', JSON.stringify(hs.reduce((c, h) => { c[h.type] = (c[h.type] || 0) + 1; return c; }, {})));
console.log('hotspot samples:', JSON.stringify(hs.slice(0, 6).map((h) => shrink(h))).slice(0, 4000));
for (const u of [pub + '/page/1/hotspots_data.json?version=' + (data.cacheToken || ''), pub + '/search.json?query=gratis', pub + '/search?query=gratis', pub + '/page/1/text.json', pub + '/texts.json', pub + '/products.json']) {
  try { const { res, body } = await get(u); console.log('\n--', u, res.status, res.headers.get('content-type'), body.length, '\n', res.ok ? body.slice(0, 1500) : ''); } catch (e) { console.log(u, 'ERR', e.message); }
}
const pdfUrl = data.config?.downloadPdfUrl;
let pdfB64 = '';
if (pdfUrl) {
  const res = await fetch(pdfUrl, { headers: H, signal: AbortSignal.timeout(60000) });
  const buf = Buffer.from(await res.arrayBuffer());
  console.log('PDF', res.status, res.headers.get('content-type'), buf.length, 'bytes');
  if (res.ok && buf.length < 18_000_000) pdfB64 = buf.toString('base64');
}
const img1 = spreads[1]?.pages?.[0]?.images?.at1200 || spreads[0].pages[0].images.at1200;
const imgRes = await fetch('https://view.publitas.com' + img1, { headers: H });
const imgBuf = Buffer.from(await imgRes.arrayBuffer());
console.log('IMG', img1, imgRes.status, imgBuf.length, 'bytes');

section('AH paging');
try {
  const h = { 'content-type': 'application/json', 'x-application': 'AHWEBSHOP', 'user-agent': 'Appie/8.22.3' };
  const tok = await fetch('https://api.ah.nl/mobile-auth/v1/auth/token/anonymous', { method: 'POST', headers: h, body: JSON.stringify({ clientId: 'appie' }), signal: AbortSignal.timeout(30000) });
  const { access_token } = await tok.json();
  const auth = { ...h, authorization: 'Bearer ' + access_token };
  const weekly = (p) => p.isBonus && !p.isInfiniteBonus && !/volume voordeel/i.test(p.bonusMechanism || '') && p.bonusSegmentDescription !== 'AHONLINE' && !(p.discountLabels || []).every((l) => l.code === 'DISCOUNT_BUNDLE_BULK');
  const segs = new Map();
  for (const [size, pages] of [[750, [0, 1, 2, 3, 4, 5]], [250, [12, 16, 20, 30, 39]], [1000, [0, 1, 2, 3]]]) {
    for (const page of pages) {
      const t0 = Date.now();
      const res = await fetch(`https://api.ah.nl/mobile-services/product/search/v2?sortOn=RELEVANCE&size=${size}&page=${page}&filters=bonus%3Dtrue`, { headers: auth, signal: AbortSignal.timeout(40000) });
      const body = await res.text();
      let d; try { d = JSON.parse(body); } catch { console.log('size', size, 'page', page, res.status, 'NOT JSON:', body.slice(0, 200)); continue; }
      const ps = d.products || [];
      const w = ps.filter(weekly);
      for (const p of w) { const k = p.bonusSegmentId || p.title; if (!segs.has(k)) segs.set(k, p); }
      console.log('size', size, 'page', page, res.status, Date.now() - t0, 'ms products', ps.length, 'weekly', w.length, 'segments so far', segs.size, 'period', JSON.stringify(w.reduce((c, p) => { c[p.bonusPeriodDescription] = (c[p.bonusPeriodDescription] || 0) + 1; return c; }, {})), d.message || '');
    }
  }
  console.log('segment samples:', JSON.stringify([...segs.values()].slice(0, 400).filter((_, i) => i % 20 === 0).map((p) => [p.bonusSegmentDescription, p.title, p.bonusMechanism, p.currentPrice, p.priceBeforeBonus, p.bonusStartDate, p.bonusEndDate, p.isBonusPrice, (p.discountLabels || []).map((l) => l.defaultDescription).join('+')])));
  for (const q of ['taxonomy', 'bonus/v1/segments', 'bonus/v2/periods', 'bonuspage/v1/section']) {
    const r = await fetch('https://api.ah.nl/mobile-services/' + q, { headers: auth }); console.log(q, r.status, (await r.text()).slice(0, 200));
  }
} catch (e) { console.log('AH ERROR', e.message); }

section('Gemini lite with folder page');
const key = (process.env.GEMINI_API_KEY || '').trim();
const ask = async (label, model, parts) => {
  const t0 = Date.now();
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json' } }),
      signal: AbortSignal.timeout(170000),
    });
    const body = await res.text();
    let info = body.slice(0, 400);
    try { const d = JSON.parse(body); if (d.usageMetadata) { const t = d.candidates[0].content.parts.map((p) => p.text || '').join(''); info = JSON.stringify(d.usageMetadata).slice(0, 200) + ' finish=' + d.candidates[0].finishReason + ' len=' + t.length + ' deals=' + (t.match(/"name"/g) || []).length + '\n' + t.slice(0, 1200) + '\n…' + t.slice(-300); } } catch {}
    console.log(label, model, '->', res.status, (Date.now() - t0) + 'ms', info);
  } catch (e) { console.log(label, model, 'ERROR', e.message, (Date.now() - t0) + 'ms'); }
};
const q = 'This is the weekly promotion folder of the Dutch supermarket Vomar. List the grocery promotions. Answer with JSON only: {"deals":[{"name":"product name in Dutch","deal":"the offer, e.g. 1+1 gratis","price":"offer price like € 1,99","from":"","until":""}]}';
if (key) {
  await ask('one page image', 'gemini-flash-lite-latest', [{ text: q }, { inlineData: { mimeType: 'image/jpeg', data: imgBuf.toString('base64') } }]);
  if (pdfB64) await ask('whole pdf', 'gemini-flash-lite-latest', [{ text: q }, { inlineData: { mimeType: 'application/pdf', data: pdfB64 } }]);
}
