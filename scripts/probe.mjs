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

const urls = [
  'https://www.vomar.nl/aanbiedingen', 'https://www.vomar.nl/folder', 'https://www.vomar.nl/folders',
  'https://www.supermarktscanner.nl/albert-heijn-aanbiedingen', 'https://www.supermarktscanner.nl/vomar-aanbiedingen',
  'https://www.folderz.nl/winkels/vomar/aanbiedingen', 'https://www.folderz.nl/aanbiedingen/vomar',
  'https://www.supermarktaanbiedingen.com/aanbiedingen/vomar', 'https://www.supermarktaanbiedingen.com/aanbiedingen/albert_heijn',
  'https://www.reclamefolder.nl/vomar/', 'https://www.kimbino.nl/vomar/', 'https://www.tiendeo.nl/folders-catalogi/vomar',
  'https://www.spotta.nl/folders/vomar', 'https://www.allefolders.nl/vomar', 'https://www.jafolders.com/Vomar-folder',
  'https://www.aanbiedingenfolders.nl/vomar', 'https://www.promopromo.nl/vomar', 'https://www.yoursupermarket.nl/vomar',
  'https://www.mijnfolders.nl/vomar', 'https://www.folderaanbiedingen.com/vomar', 'https://www.ah.nl/bonus',
];
let vomarHtml = '';
for (const u of urls) {
  try {
    const { res, body } = await get(u);
    const text = htmlToText(body);
    const euros = (text.match(/€|\d,\d\d\b/g) || []).length;
    section(`${u} -> ${res.status} final=${res.url} type=${res.headers.get('content-type')} html=${body.length} text=${text.length} priceSignals=${euros}`);
    const at = Math.max(0, text.search(/€|1\+1|gratis/i) - 200);
    if (res.ok) console.log(text.slice(at, at + 700).replace(/\n/g, ' / '));
    if (u === 'https://www.vomar.nl/aanbiedingen') vomarHtml = body;
  } catch (e) { section(`${u} -> ERROR ${e.message} ${e.cause?.code || ''}`); }
}

section('vomar.nl/aanbiedingen: interesting URLs and snippets');
const found = new Set();
for (const m of vomarHtml.matchAll(/(?:https?:)?(?:\\u002F\\u002F|\/\/)[^"'\s<>)]+|"(?:\\u002F|\/)[^"\s]{3,200}"/g)) {
  const s = m[0].replace(/\\u002F/g, '/');
  if (/pdf|publitas|folder|flip|api|issuu|ipaper|leaflet|actie|aanbied|cloudfront|json/i.test(s) && !/recept/i.test(s)) found.add(s.slice(0, 220));
}
console.log([...found].slice(0, 150).join('\n'));
for (const m of vomarHtml.matchAll(/.{200}(?:\.pdf|publitas|flipbook|iframe|leaflet).{200}/gi)) console.log('SNIP: ' + m[0].replace(/\s+/g, ' '));
section('vomar script srcs');
console.log([...vomarHtml.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+\.js)"/g)].map((m) => m[1]).slice(0, 40).join('\n'));
section('vomar visible text start');
console.log(htmlToText(vomarHtml).slice(0, 2500));

section('AH app api');
try {
  const h = { 'content-type': 'application/json', 'x-application': 'AHWEBSHOP', 'user-agent': 'Appie/8.22.3' };
  const tok = await fetch('https://api.ah.nl/mobile-auth/v1/auth/token/anonymous', { method: 'POST', headers: h, body: JSON.stringify({ clientId: 'appie' }), signal: AbortSignal.timeout(30000) });
  console.log('token', tok.status);
  const { access_token } = await tok.json();
  const auth = { ...h, authorization: 'Bearer ' + access_token };
  const tries = [
    'product/search/v2?sortOn=RELEVANCE&size=750&page=0&bonus=true',
    'product/search/v2?sortOn=RELEVANCE&size=750&page=1&bonus=true',
    'product/search/v2?sortOn=RELEVANCE&size=750&page=0&bonus=BONUS',
    'product/search/v2?sortOn=RELEVANCE&size=750&page=0&filters=bonus%3Dtrue',
    'product/search/v2?sortOn=RELEVANCE&size=750&page=0',
    'bonuspage/v1/metadata',
    'bonuspage/v2/metadata',
  ];
  for (const t of tries) {
    const res = await fetch('https://api.ah.nl/mobile-services/' + t, { headers: auth, signal: AbortSignal.timeout(30000) });
    const body = await res.text();
    console.log('\n--', t, '->', res.status, body.length);
    try {
      const d = JSON.parse(body);
      if (d.products) {
        const b = d.products.filter((p) => p.bonusMechanism || p.isBonus || p.discountLabels?.length);
        console.log('products', d.products.length, 'bonus', b.length, 'page', JSON.stringify(d.page), 'keys', Object.keys(d).join(','));
        console.log('filters', JSON.stringify(d.filters || d.aggregation || '').slice(0, 1500));
        console.log('sample bonus', JSON.stringify(b.slice(0, 2)).slice(0, 2500));
      } else console.log(body.slice(0, 2500));
    } catch { console.log(body.slice(0, 500)); }
  }
} catch (e) { console.log('AH ERROR', e.message); }

section('Gemini');
const key = (process.env.GEMINI_API_KEY || '').trim();
if (key) {
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
    const d = await res.json();
    console.log('models', res.status, (d.models || []).map((m) => m.name.replace('models/', '')).filter((n) => /flash/.test(n)).join(', '));
  } catch (e) { console.log('list error', e.message); }
  const prompt = 'Answer with JSON only: {"deals":[{"name":"...","deal":"..."}]} listing 40 made-up Dutch supermarket promotions.';
  const configs = [
    ['gemini-flash-latest', {}],
    ['gemini-flash-latest', { thinkingConfig: { thinkingBudget: 0 } }],
    ['gemini-flash-lite-latest', {}],
    ['gemini-2.5-flash', { thinkingConfig: { thinkingBudget: 0 } }],
    ['gemini-2.5-flash-lite', {}],
  ];
  for (const [model, extra] of configs) {
    const t0 = Date.now();
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', ...extra } }),
        signal: AbortSignal.timeout(120000),
      });
      const body = await res.text();
      let info = body.slice(0, 300);
      try { const d = JSON.parse(body); if (d.usageMetadata) info = JSON.stringify(d.usageMetadata) + ' modelVersion=' + d.modelVersion; } catch {}
      console.log(model, JSON.stringify(extra), '->', res.status, (Date.now() - t0) + 'ms', info);
    } catch (e) { console.log(model, JSON.stringify(extra), 'ERROR', e.message, (Date.now() - t0) + 'ms'); }
  }
}
