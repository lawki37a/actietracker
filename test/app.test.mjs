import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { cleanItems } from '../worker/index.js';
import { htmlToText, embeddedData, parseJsonLoose, cleanDeals, cleanMatching, newMatches } from '../scripts/lib.mjs';
import { run } from '../scripts/check.mjs';

// ---- a tiny stand-in for Cloudflare storage ----
function fakeEnv(passcode = 'geheim') {
  const data = new Map();
  return {
    APP_PASSCODE: passcode,
    KV: {
      async get(key, type) {
        const v = data.get(key);
        return v == null ? null : type === 'json' ? JSON.parse(v) : v;
      },
      async put(key, value) { data.set(key, value); },
    },
  };
}
const call = (env, path, { method = 'GET', body, passcode = 'geheim' } = {}) =>
  worker.fetch(new Request('https://app.test' + path, {
    method,
    headers: { authorization: 'Bearer ' + passcode, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);

test('worker: refuses a wrong passcode and a missing passcode setup', async () => {
  assert.equal((await call(fakeEnv(), '/api/state', { passcode: 'fout' })).status, 401);
  assert.equal((await call(fakeEnv(''), '/api/state')).status, 503);
});

test('worker: saves, cleans and returns the list', async () => {
  const env = fakeEnv();
  const res = await call(env, '/api/list', {
    method: 'PUT',
    body: { products: ['  Kipfilet ', 'kipfilet', '', 42, 'Yoghurt'], meals: ['Pasta   bolognese'] },
  });
  assert.equal(res.status, 200);
  const state = await (await call(env, '/api/state')).json();
  assert.deepEqual(state.list.products, ['Kipfilet', 'Yoghurt']);
  assert.deepEqual(state.list.meals, ['Pasta bolognese']);
  assert.equal(state.results, null);
});

test('worker: deleting an item is saving the list without it', async () => {
  const env = fakeEnv();
  await call(env, '/api/list', { method: 'PUT', body: { products: ['Kipfilet', 'Yoghurt'], meals: [] } });
  await call(env, '/api/list', { method: 'PUT', body: { products: ['Yoghurt'], meals: [] } });
  const state = await (await call(env, '/api/state')).json();
  assert.deepEqual(state.list.products, ['Yoghurt']);
});

test('worker: rejects broken results and unknown paths', async () => {
  const env = fakeEnv();
  assert.equal((await call(env, '/api/results', { method: 'PUT', body: [1, 2] })).status, 400);
  assert.equal((await call(env, '/api/nope')).status, 404);
});

test('cleanItems caps length and count', () => {
  assert.equal(cleanItems(['x'.repeat(200)])[0].length, 80);
  assert.equal(cleanItems(Array.from({ length: 500 }, (_, i) => 'item ' + i)).length, 200);
  assert.deepEqual(cleanItems('nope'), []);
});

test('htmlToText keeps visible text and drops code', () => {
  const text = htmlToText('<html><head><title>x</title></head><body><script>var a=1</script>' +
    '<div><img src="a.png" alt="AH Kipfilet"><p>2e halve prijs &amp; meer</p><span>&euro; 4,99</span></div></body></html>');
  assert.match(text, /AH Kipfilet/);
  assert.match(text, /2e halve prijs & meer/);
  assert.match(text, /€ 4,99/);
  assert.doesNotMatch(text, /var a/);
});

test('embeddedData picks up JSON shipped inside the page', () => {
  const blob = JSON.stringify({ offers: Array.from({ length: 20 }, (_, i) => ({ name: 'Product ' + i })) });
  const data = embeddedData(`<script type="application/json">${blob}</script><script>console.log(1)</script>`);
  assert.match(data, /Product 19/);
  assert.doesNotMatch(data, /console\.log/);
});

test('parseJsonLoose handles fences and chatter', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonLoose('Here you go: {"a":[1,2]} thanks'), { a: [1, 2] });
  assert.throws(() => parseJsonLoose('no json here'));
});

test('cleanDeals drops junk and duplicates', () => {
  const deals = cleanDeals({ deals: [
    { name: 'Kipfilet', deal: '1+1 gratis' }, { name: 'Kipfilet', deal: '1+1 gratis' },
    { name: '', deal: 'x' }, { name: 'Zonder actie' }, null, 'tekst',
  ] }, 'ah');
  assert.equal(deals.length, 1);
  assert.equal(deals[0].store, 'ah');
});

test('cleanMatching only keeps real list items and real deals', () => {
  const deals = cleanDeals([{ name: 'AH Kipfilet', deal: '1+1' }, { name: 'Gehakt', price: '€ 2,29' }], 'ah');
  const list = { products: ['Kipfilet'], meals: ['Pasta bolognese'] };
  const out = cleanMatching({
    matches: [{ item: 'kipfilet', deal: 0 }, { item: 'Verzonnen', deal: 0 }, { item: 'Kipfilet', deal: 99 }, { item: 'Pasta bolognese', deal: 1 }],
    meals: [{ title: 'Bolognese', why: 'Gehakt is on actie', uses: [1, 1, 7] }, { why: 'no title' }],
  }, deals, list);
  assert.deepEqual(out.matches, [{ item: 'Kipfilet', deal: 0 }, { item: 'Pasta bolognese', deal: 1 }]);
  assert.deepEqual(out.meals, [{ title: 'Bolognese', why: 'Gehakt is on actie', uses: [1] }]);
});

test('newMatches ignores matches that were already reported', () => {
  const deals = cleanDeals([{ name: 'AH Kipfilet', deal: '1+1' }, { name: 'Gehakt', price: '€ 2,29' }], 'ah');
  const matches = [{ item: 'Kipfilet', deal: 0 }, { item: 'Pasta bolognese', deal: 1 }];
  const previous = { deals: [deals[1], deals[0]], matches: [{ item: 'Kipfilet', deal: 1 }] };
  assert.deepEqual(newMatches(matches, deals, previous), [{ item: 'Pasta bolognese', deal: 1 }]);
  assert.equal(newMatches(matches, deals, null).length, 2);
});

// ---- the whole daily check, with the internet replaced by stand-ins ----
function fakeInternet({ env, pages, geminiFails = false }) {
  const sent = { ntfy: [], gemini: [] };
  const page = '<html><body>' + '<div><p>AH Kipfilet</p><p>1+1 gratis</p></div>'.repeat(120) + '</body></html>';
  const fetchFn = async (url, options = {}) => {
    url = String(url);
    if (url.startsWith('https://app.test')) return worker.fetch(new Request(url, options), env);
    if (url.startsWith('https://generativelanguage.googleapis.com')) {
      if (geminiFails) return new Response('{"error":"quota"}', { status: 429 });
      const prompt = JSON.parse(options.body).contents[0].parts[0].text;
      sent.gemini.push({ url, prompt });
      const answer = prompt.includes('Task 1')
        ? { matches: [{ item: 'Kipfilet', deal: 0 }], meals: [{ title: 'Kip met rijst', why: 'Kipfilet is on actie.', uses: [0] }] }
        : { deals: [
            { name: 'AH Kipfilet', deal: '1+1 gratis', price: '', from: '7 dec', until: '13 dec' },
            { name: 'Optimel drinkyoghurt', deal: '', price: '€ 0,99' },
            { name: 'Blue Band vloeibaar', deal: '1+1 gratis' },
          ] };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
    }
    if (url === 'https://ntfy.sh') { sent.ntfy.push(JSON.parse(options.body)); return new Response('ok'); }
    const status = pages[url] ?? 404;
    return new Response(status === 200 ? page : 'blocked', { status });
  };
  return { fetchFn, sent };
}
const SOURCES = {
  ah: { name: 'Albert Heijn', pages: ['https://ah.test/bonus'], fallback: ['https://mirror.test/ah'] },
  dirk: { name: 'Dirk', pages: ['https://dirk.test/a'], fallback: ['https://mirror.test/dirk'] },
};
const SETTINGS = { APP_URL: 'https://app.test/', APP_PASSCODE: 'geheim', GEMINI_API_KEY: 'k', NTFY_TOPIC: 'mijn-topic' };
const quiet = { sleep: async () => {}, log: () => {} };

test('daily check: reads stores, uses the fallback, saves, alerts once', async () => {
  const env = fakeEnv();
  await call(env, '/api/list', { method: 'PUT', body: { products: ['Kipfilet'], meals: [] } });
  const net = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200, 'https://dirk.test/a': 403, 'https://mirror.test/dirk': 200 } });

  const first = await run({ env: SETTINGS, fetchFn: net.fetchFn, sources: SOURCES, ...quiet });
  assert.equal(first.ok, true);
  assert.equal(first.report.stores.ah.ok, true);
  assert.equal(first.report.stores.dirk.source, 'mirror.test');
  assert.equal(first.report.matching.newMatches, 1);
  assert.equal(net.sent.ntfy.length, 1);
  assert.match(net.sent.ntfy[0].message, /AH Kipfilet: 1\+1 gratis \(Albert Heijn\)/);
  assert.ok(!JSON.stringify(first.report).includes('geheim'), 'report must not contain the passcode');

  const state = await (await call(env, '/api/state')).json();
  assert.equal(state.results.deals.length, 6);
  assert.deepEqual(state.results.matches, [{ item: 'Kipfilet', deal: 0 }]);
  assert.equal(state.results.meals[0].title, 'Kip met rijst');

  // Same acties the next day: no second alert.
  const second = await run({ env: SETTINGS, fetchFn: net.fetchFn, sources: SOURCES, ...quiet });
  assert.equal(second.report.matching.newMatches, 0);
  assert.equal(net.sent.ntfy.length, 1);
});

test('daily check: accepts an app address without https://', async () => {
  const env = fakeEnv();
  const net = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200, 'https://dirk.test/a': 200 } });
  const { ok } = await run({ env: { ...SETTINGS, APP_URL: 'app.test' }, fetchFn: net.fetchFn, sources: SOURCES, ...quiet });
  assert.equal(ok, true);
});

test('daily check: empty list skips matching but still saves the acties', async () => {
  const env = fakeEnv();
  const net = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200, 'https://dirk.test/a': 200 } });
  const { ok, report } = await run({ env: SETTINGS, fetchFn: net.fetchFn, sources: SOURCES, ...quiet });
  assert.equal(ok, true);
  assert.equal(report.matching.skipped, 'The list is empty.');
  assert.equal(net.sent.gemini.length, 2);
  assert.equal(net.sent.ntfy.length, 0);
});

test('daily check: when nothing can be read, old results stay and the run fails', async () => {
  const env = fakeEnv();
  await env.KV.put('results', JSON.stringify({ updatedAt: 'old', deals: [{ store: 'ah', name: 'Oud', deal: 'x' }], matches: [], meals: [] }));
  const net = fakeInternet({ env, pages: {} });
  const { ok, report } = await run({ env: SETTINGS, fetchFn: net.fetchFn, sources: SOURCES, ...quiet });
  assert.equal(ok, false);
  assert.match(report.error, /No acties/);
  const state = await (await call(env, '/api/state')).json();
  assert.equal(state.results.updatedAt, 'old');
  assert.equal(state.results.deals.length, 1);
  assert.equal(state.results.stores.ah.ok, false);
});

test('daily check: reports missing settings and Gemini trouble clearly', async () => {
  const missing = await run({ env: {}, sources: SOURCES, ...quiet });
  assert.match(missing.report.error, /APP_URL, APP_PASSCODE, GEMINI_API_KEY/);

  const env = fakeEnv();
  const net = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200, 'https://dirk.test/a': 200 }, geminiFails: true });
  const { ok, report } = await run({ env: { ...SETTINGS, GEMINI_MODEL: 'm' }, fetchFn: net.fetchFn, sources: SOURCES, ...quiet });
  assert.equal(ok, false);
  assert.match(report.stores.ah.error, /HTTP 429/);
});

test('live matching: yoghurt and jogurt find the same acties, and nothing else', async () => {
  const { canon, liveMatches } = await import('../public/match.js');
  const deals = [
    { name: 'Dirk magere jogurt 1 l' },
    { name: 'Campina Yoghurt vanille' },
    { name: 'Dirk kipfilet' },
    { name: 'Griekse yogurt' },
  ];
  assert.equal(canon('Joghurt'), canon('yoghurt'));
  assert.deepEqual(liveMatches(deals, ['yoghurt']).map((m) => m.deal), [0, 1, 3]);
  assert.deepEqual(liveMatches(deals, ['jogurt']).map((m) => m.deal), [0, 1, 3]);
  assert.deepEqual(liveMatches(deals, ['magere yoghurt']).map((m) => m.deal), [0]);
});
