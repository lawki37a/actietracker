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


const show = async (u) => {
  try {
    const { res, body } = await get(u);
    const text = htmlToText(body);
    section(`${u} -> ${res.status} final=${res.url} type=${res.headers.get('content-type')} len=${body.length} text=${text.length}`);
    return { res, body, text };
  } catch (e) { section(`${u} -> ERROR ${e.message} ${e.cause?.code || ''}`); return { body: '', text: '' }; }
};
// Vomar site pages: which publitas iframes do they hold?
for (const p of ['folder-deze-week', 'folder-volgende-week', 'weekendfolder-deze-week', 'folder-deze-avond', 'acties']) {
  const { body } = await show('https://www.vomar.nl/' + p);
  console.log([...new Set([...body.matchAll(/https?:(?:\\u002F\\u002F|\/\/)view\.publitas\.com[^"'\s<>]+/g)].map((m) => m[0].replace(/\\u002F/g, '/')))].join('\n'));
}
let pubBase = '';
for (const u of ['https://view.publitas.com/folder-deze-week', 'https://view.publitas.com/folder-volgende-week']) {
  const { res, body, text } = await show(u);
  if (!res) continue;
  if (!pubBase) pubBase = res.url.replace(/[?#].*$/, '').replace(/\/(page\/.*)?$/, '');
  console.log('TEXT:', text.slice(0, 1500).replace(/\n/g, ' / '));
  const urls = new Set();
  for (const m of body.matchAll(/https?:\/\/[^"'\s<>\\)]+|"\/[^"\s]{3,200}"/g)) if (/pdf|json|data|text|page/i.test(m[0])) urls.add(m[0].slice(0, 250));
  console.log('URLS:\n' + [...urls].slice(0, 80).join('\n'));
  for (const m of body.matchAll(/.{300}(?:\.pdf|pdfUrl|downloadPdf|"text"|textUrl|hotspots).{300}/gi)) console.log('SNIP: ' + m[0].replace(/\s+/g, ' '));
  console.log('SCRIPT STARTS:', [...body.matchAll(/<script\b[^>]*>([\s\S]{0,400})/g)].map((m) => m[1].replace(/\s+/g, ' ')).join('\n  | '));
}
console.log('pubBase', pubBase);
if (pubBase) {
  for (const suffix of ['/data.json', '/page/1', '/page/2-3', '/spreads.json', '/pages.json', '/hotspots_data.json', '/pdfs/download', '/sitemap.xml', '/text']) {
    const { res, body, text } = await show(pubBase + suffix);
    if (res?.ok) console.log((/json/.test(res.headers.get('content-type') || '') ? body : text).slice(0, 3000));
  }
}

section('AH app api');
try {
  const h = { 'content-type': 'application/json', 'x-application': 'AHWEBSHOP', 'user-agent': 'Appie/8.22.3' };
  const tok = await fetch('https://api.ah.nl/mobile-auth/v1/auth/token/anonymous', { method: 'POST', headers: h, body: JSON.stringify({ clientId: 'appie' }), signal: AbortSignal.timeout(30000) });
  const { access_token } = await tok.json();
  const auth = { ...h, authorization: 'Bearer ' + access_token };
  const count = (arr, f) => { const c = {}; for (const x of arr) { const k = String(f(x)); c[k] = (c[k] || 0) + 1; } return JSON.stringify(Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 25)); };
  for (const t of ['product/search/v2?sortOn=RELEVANCE&size=750&page=0&filters=bonus%3Dtrue', 'product/search/v2?sortOn=RELEVANCE&size=750&page=5&filters=bonus%3Dtrue', 'product/search/v2?sortOn=RELEVANCE&size=750&page=13&filters=bonus%3Dtrue', 'product/search/v2?size=30&page=0&query=yoghurt&filters=bonus%3Dtrue']) {
    const res = await fetch('https://api.ah.nl/mobile-services/' + t, { headers: auth, signal: AbortSignal.timeout(30000) });
    const d = await res.json();
    const ps = d.products || [];
    console.log('\n--', t, res.status, 'products', ps.length, JSON.stringify(d.page));
    console.log('bonusfilter', JSON.stringify((d.filters || []).filter((f) => /bonus|actie|aanbied/i.test(JSON.stringify(f).slice(0, 80)))).slice(0, 800));
    console.log('filter ids', (d.filters || []).map((f) => f.id + ':' + (f.options || []).length).join(' '));
    console.log('isBonus', count(ps, (p) => p.isBonus));
    console.log('mechanism', count(ps, (p) => p.bonusMechanism));
    console.log('start', count(ps, (p) => p.bonusStartDate));
    console.log('end', count(ps, (p) => p.bonusEndDate));
    console.log('labels', count(ps, (p) => (p.discountLabels || []).map((l) => l.code).join('+')));
    console.log('segmentType', count(ps, (p) => p.bonusSegmentDescription || p.bonusPeriodDescription || p.promotionType));
    console.log('SAMPLES', JSON.stringify(ps.slice(0, 3).map(({ images, ...rest }) => rest)).slice(0, 5000));
  }
} catch (e) { console.log('AH ERROR', e.message); }

section('Gemini');
const key = (process.env.GEMINI_API_KEY || '').trim();
if (key) {
  const prompt = 'Answer with JSON only: {"deals":[{"name":"...","deal":"..."}]} listing 40 made-up Dutch supermarket promotions.';
  const configs = [
    ['gemini-flash-latest', {}],
    ['gemini-3.8-flash', {}],
    ['gemini-3.6-flash', {}],
    ['gemini-3.5-flash', {}],
    ['gemini-flash-lite-latest', { thinkingConfig: { thinkingBudget: 0 } }],
    ['gemini-3.5-flash-lite', {}],
  ];
  for (const [model, extra] of configs) {
    const t0 = Date.now();
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', ...extra } }),
        signal: AbortSignal.timeout(60000),
      });
      const body = await res.text();
      let info = body.slice(0, 300);
      try { const d = JSON.parse(body); if (d.usageMetadata) info = JSON.stringify(d.usageMetadata) + ' modelVersion=' + d.modelVersion; } catch {}
      console.log(model, JSON.stringify(extra), '->', res.status, (Date.now() - t0) + 'ms', info);
    } catch (e) { console.log(model, JSON.stringify(extra), 'ERROR', e.message, (Date.now() - t0) + 'ms'); }
  }
}
