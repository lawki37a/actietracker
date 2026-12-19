import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { cleanItems } from '../worker/index.js';
import {
  htmlToText, embeddedData, parseJsonLoose, cleanDeals, cleanMatching, newMatches,
  ahDeals, publitasPages, priceSignals, carryOver, shortDate, untilIso, dealExpired,
} from '../scripts/lib.mjs';
import { run } from '../scripts/check.mjs';

// ---- a tiny stand-in for Cloudflare storage ----
function fakeEnv(passcode = 'geheim') {
  const data = new Map();
  return {
    APP_PASSCODE: passcode,
    API_LIMITER: { async limit() { return { success: true }; } },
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
  const first = await (await call(env, '/api/state')).json();
  await call(env, '/api/list', { method: 'PUT', body: { products: ['Yoghurt'], meals: [], updatedAt: first.list.updatedAt } });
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

// ---- Albert Heijn app data and the Vomar online folder ----
const ahProduct = (over) => ({
  title: 'Coca-Cola Zero sugar', isBonus: true, isInfiniteBonus: false, promotionType: 'NATIONAL',
  bonusSegmentId: 1, bonusSegmentDescription: 'Alle Coca-Cola 1.5 literflessen*', bonusMechanism: '4 VOOR 7.99',
  bonusStartDate: '2026-11-30', bonusEndDate: '2026-12-06', currentPrice: null, isBonusPrice: false, ...over,
});

test('ahDeals: one deal per actie, without bulk discounts, other shops and old acties', () => {
  const deals = ahDeals([
    ahProduct({}),
    ahProduct({ title: 'Coca-Cola Regular' }),
    ahProduct({ bonusSegmentId: 2, bonusSegmentDescription: 'AH Erwtensoep verspakket', title: 'AH Erwtensoep verspakket', bonusMechanism: '1 EURO KORTING', currentPrice: 3.19, isBonusPrice: true, bonusStartDate: '2026-12-07', bonusEndDate: '2026-12-13' }),
    ahProduct({ bonusSegmentId: 3, bonusSegmentDescription: 'AHONLINE', bonusMechanism: '5% volume voordeel', isInfiniteBonus: true }),
    ahProduct({ bonusSegmentId: 4, bonusSegmentDescription: 'Biodermal', promotionType: 'ETOS' }),
    ahProduct({ bonusSegmentId: 5, bonusSegmentDescription: 'Vorige week', bonusEndDate: '2026-11-29' }),
    ahProduct({ bonusSegmentId: 6, bonusSegmentDescription: 'Over een maand', bonusStartDate: '2027-01-04', bonusEndDate: '2027-01-10' }),
    ahProduct({ bonusSegmentId: 0, bonusSegmentDescription: '', bonusMechanism: null }),
    null,
  ], '2026-12-06');
  assert.deepEqual(deals, [
    { name: 'Alle Coca-Cola 1.5 literflessen', deal: '4 voor 7.99', price: '', from: '30 nov', until: '6 dec' },
    { name: 'AH Erwtensoep verspakket', deal: '1 euro korting', price: '€ 3,19', from: '7 dec', until: '13 dec' },
  ]);
  assert.equal(shortDate('2026-03-01'), '1 mrt');
});

test('publitasPages lists every folder page with its text and picture', () => {
  const pages = publitasPages([
    { pages: [{ number: 1, text: 'Coca-Cola\n\n4 flessen ¤6,99', images: { at1000: '/1/2/pages/a-at1000.jpg', at200: '/x.jpg' } }] },
    { pages: [{ number: 2, images: {} }, { number: 3, text: 'Kipfilet', images: { at800: '/b.jpg' } }] },
  ]);
  assert.deepEqual(pages.map((p) => p.number), [1, 2, 3]);
  assert.equal(pages[0].image, 'https://view.publitas.com/1/2/pages/a-at1000.jpg');
  assert.match(pages[0].text, /4 flessen €6,99/);
  assert.equal(pages[1].image, '');
  assert.deepEqual(publitasPages('nope'), []);
});

test('priceSignals tells a page with acties from a page with only menus', () => {
  assert.ok(priceSignals('Kipfilet 1+1 gratis € 4,99\nCola 2e halve prijs\n25% korting') >= 4);
  assert.equal(priceSignals('Recepten\nWinkels\nFolder niet ontvangen?'), 0);
});

test('carryOver keeps earlier matches pointing at the same acties', () => {
  const kip = { store: 'ah', name: 'AH Kipfilet', deal: '1+1', price: '' };
  const gehakt = { store: 'dirk', name: 'Gehakt', deal: '', price: '€ 2,29' };
  const weg = { store: 'dirk', name: 'Weg', deal: 'x', price: '' };
  const previous = { deals: [weg, kip, gehakt], matches: [{ item: 'Kipfilet', deal: 1 }, { item: 'Oud', deal: 0 }], meals: [{ title: 'Kip', why: '', uses: [1, 0, 2] }] };
  assert.deepEqual(carryOver(previous, [gehakt, kip]), {
    matches: [{ item: 'Kipfilet', deal: 1 }],
    meals: [{ title: 'Kip', why: '', uses: [1, 0] }],
  });
  assert.deepEqual(carryOver(null, [kip]), { matches: [], meals: [] });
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
      sent.gemini.push({ url, prompt, images: JSON.parse(options.body).contents[0].parts.length - 1 });
      const answer = prompt.includes('Task 1')
        ? { matches: [{ item: 'Kipfilet', deal: 0 }], meals: [{ title: 'Kip met rijst', why: 'Kipfilet is on actie.', uses: [0] }] }
        : { deals: [
            { name: 'AH Kipfilet', deal: '1+1 gratis', price: '', from: '7 dec', until: '31 dec' },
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

test('daily check: a store that cannot be read keeps its earlier acties, marked as old', async () => {
  const env = fakeEnv();
  await call(env, '/api/list', { method: 'PUT', body: { products: ['Kipfilet'], meals: [] } });
  const good = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200, 'https://dirk.test/a': 200 } });
  const day1 = new Date('2026-12-06T05:00:00Z');
  await run({ env: SETTINGS, fetchFn: good.fetchFn, sources: SOURCES, now: day1, ...quiet });

  // Next day Dirk is blocked everywhere.
  const bad = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200 } });
  const { ok, report } = await run({ env: SETTINGS, fetchFn: bad.fetchFn, sources: SOURCES, now: new Date('2026-12-07T05:00:00Z'), ...quiet });
  assert.equal(ok, false, 'one unreadable store fails the run');
  assert.match(report.error, /dirk/);
  assert.equal(report.stores.dirk.ok, false);
  assert.equal(report.stores.dirk.stale, true);
  const { results } = await (await call(env, '/api/state')).json();
  assert.equal(results.deals.filter((d) => d.store === 'dirk').length, 3);
  assert.deepEqual(results.stores.dirk, { ok: false, count: 3, source: '', stale: true, partial: false, readAt: day1.toISOString() });
  assert.equal(results.stores.ah.ok, true);
  assert.deepEqual(results.matches, [{ item: 'Kipfilet', deal: 0 }]);

  // Eight days later the old Dirk acties are too old to show.
  const later = await run({ env: SETTINGS, fetchFn: bad.fetchFn, sources: SOURCES, now: new Date('2026-12-14T06:00:00Z'), ...quiet });
  assert.equal(later.ok, false);
  assert.equal(later.report.stores.dirk.stale, undefined);
  const after = (await (await call(env, '/api/state')).json()).results;
  assert.equal(after.deals.filter((d) => d.store === 'dirk').length, 0);
});

test('daily check: when Gemini fails at matching, earlier matches and meals stay', async () => {
  const env = fakeEnv();
  await call(env, '/api/list', { method: 'PUT', body: { products: ['Kipfilet'], meals: [] } });
  const net = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200, 'https://dirk.test/a': 200 } });
  await run({ env: SETTINGS, fetchFn: net.fetchFn, sources: SOURCES, ...quiet });
  const fetchFn = (url, options) => String(url).includes('googleapis') && JSON.parse(options.body).contents[0].parts[0].text.includes('Task 1')
    ? new Response('{"error":"busy"}', { status: 503 }) : net.fetchFn(url, options);
  const { ok, report } = await run({ env: SETTINGS, fetchFn, sources: SOURCES, ...quiet });
  assert.equal(ok, false);
  assert.equal(report.matching.keptFromBefore, true);
  const { results } = await (await call(env, '/api/state')).json();
  assert.deepEqual(results.matches, [{ item: 'Kipfilet', deal: 0 }]);
  assert.equal(results.meals[0].title, 'Kip met rijst');
});

test('daily check: a Gemini model that does not answer in time is skipped for the rest of the run', async () => {
  const env = fakeEnv();
  const net = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200, 'https://dirk.test/a': 200 } });
  const asked = [];
  const fetchFn = async (url, options) => {
    const model = /models\/([^:]+):/.exec(String(url))?.[1];
    if (!model) return net.fetchFn(url, options);
    asked.push(model);
    if (model === 'gemini-flash-lite-latest') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return net.fetchFn(url, options);
  };
  const { ok, report } = await run({ env: SETTINGS, fetchFn, sources: SOURCES, ...quiet });
  assert.equal(ok, true);
  assert.equal(report.model, 'gemini-3.5-flash-lite');
  assert.deepEqual(asked, ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']);
});

test('daily check: Albert Heijn from its app data (no Gemini) and Vomar from its online folder (pictures)', async () => {
  const env = fakeEnv();
  const net = fakeInternet({ env, pages: {} });
  const products = Array.from({ length: 5 }, (_, i) => ahProduct({ bonusSegmentId: i + 1, bonusSegmentDescription: 'AH actie ' + i }));
  const fetchFn = async (url, options = {}) => {
    url = String(url);
    if (url.endsWith('/auth/token/anonymous')) return Response.json({ access_token: 't' });
    if (url.startsWith('https://api.ah.nl/mobile-services/product/search/v2')) {
      assert.equal(options.headers.authorization, 'Bearer t');
      return Response.json({ products, filters: [{ id: 'taxonomy', options: [{ id: '10' }] }] });
    }
    if (url === 'https://view.publitas.com/folder-deze-week') return new Response('<html></html>');
    if (url === 'https://view.publitas.com/folder-deze-week/spreads.json') {
      return Response.json(Array.from({ length: 14 }, (_, i) => ({ pages: [{ number: i + 1, text: 'pagina ' + (i + 1), images: { at1000: `/p${i + 1}.jpg` } }] })));
    }
    if (/^https:\/\/view\.publitas\.com\/p\d+\.jpg$/.test(url)) return new Response(new Uint8Array([1, 2, 3]));
    return net.fetchFn(url, options);
  };
  const sources = {
    ah: { name: 'Albert Heijn', pages: ['ah-app'], fallback: [] },
    vomar: { name: 'Vomar', pages: ['publitas:folder-deze-week', 'publitas:folder-volgende-week'], fallback: [] },
  };
  const { ok, report } = await run({ env: SETTINGS, fetchFn, sources, now: new Date('2026-12-06T08:00:00Z'), ...quiet });
  assert.equal(ok, true);
  assert.deepEqual([report.stores.ah.ok, report.stores.ah.count, report.stores.ah.source], [true, 5, 'AH app']);
  assert.deepEqual([report.stores.vomar.ok, report.stores.vomar.source], [true, 'online folder']);
  assert.equal(report.stores.vomar.tried[0].images, 14);
  assert.equal(report.stores.vomar.tried[1].status, 404);
  // Only the Vomar folder went to Gemini: 14 pages in two questions of at most 12 pictures.
  assert.equal(net.sent.gemini.length, 2);
  assert.match(net.sent.gemini[0].prompt, /12 pictures[\s\S]*--- page 12\npagina 12/);
  assert.equal(net.sent.gemini[0].images, 12);
  assert.equal(net.sent.gemini[1].images, 2);
});

test('daily check: a page without prices is not sent to Gemini', async () => {
  const env = fakeEnv();
  const net = fakeInternet({ env, pages: { 'https://dirk.test/a': 200 } });
  const junk = '<html><body>' + '<p>Recepten en winkels</p>'.repeat(500) + '</body></html>';
  const fetchFn = (url, options) => String(url) === 'https://ah.test/bonus' ? new Response(junk) : net.fetchFn(url, options);
  const { report } = await run({ env: SETTINGS, fetchFn, sources: SOURCES, ...quiet });
  assert.equal(report.stores.ah.ok, false);
  assert.match(report.stores.ah.tried[0].skipped, /No acties/);
  assert.equal(net.sent.gemini.length, 1);
});

test('live matching: milk does not find Milka, compounds and plurals still match', async () => {
  const { dealMatchesItem } = await import('../public/match.js');
  assert.equal(dealMatchesItem({ name: 'Milka Sensations Maxi Cookies' }, 'Milk'), false);
  assert.equal(dealMatchesItem({ name: 'Alle Optimel drinkyoghurt literpakken' }, 'Yoghurt'), true);
  assert.equal(dealMatchesItem({ name: 'AH Bananen' }, 'banaan'), false);
  assert.equal(dealMatchesItem({ name: 'Verse eieren 10 stuks' }, 'ei'), false);
  assert.equal(dealMatchesItem({ name: 'Tomaten tros' }, 'tomaat'), false);
  assert.equal(dealMatchesItem({ name: 'Paprikas rood' }, 'paprika'), true);
});

test('removed matches: the rule is remembered and applied', async () => {
  const { blockRule, isBlocked, liveMatches } = await import('../public/match.js');
  const drink = { name: 'Alle Optimel drinkyoghurt literpakken' };
  const pudding = { name: 'XXL FIT Pudding, Mousse of Yoghurt' };
  const plain = { name: "Zuivelhoeve Boer'n yoghurt" };
  const r1 = blockRule(drink, 'Yoghurt');
  assert.deepEqual(r1, { item: 'Yoghurt', word: 'drinkyogurt' });
  const r2 = blockRule(pudding, 'Yoghurt');
  assert.ok(r2.name && !r2.word);
  const blocked = [r1, r2];
  assert.equal(isBlocked({ name: 'Campina drinkyoghurt aardbei' }, 'yoghurt', blocked), true);
  assert.equal(isBlocked(pudding, 'Yoghurt', blocked), true);
  assert.equal(isBlocked(plain, 'Yoghurt', blocked), false);
  assert.equal(isBlocked(drink, 'Kwark', blocked), false);
  assert.deepEqual(liveMatches([drink, pudding, plain], ['Yoghurt'], blocked).map((m) => m.deal), [2]);
});

test('worker keeps removed-match rules only for items on the list', async () => {
  const { cleanBlocked } = await import('../worker/index.js');
  const rules = [{ item: 'Milk', word: 'Milka' }, { item: 'Gone', word: 'x' }, { item: 'Milk' }, { item: 'Milk', word: 'milka' }];
  assert.deepEqual(cleanBlocked(rules, ['milk']), [{ item: 'Milk', word: 'milka' }]);
});

test('worker: wrong passcodes are refused whatever their length, and too many tries get 429', async () => {
  const env = fakeEnv('een-lange-geheime-zin');
  for (const passcode of ['x', 'een-lange-geheime-zi', 'een-lange-geheime-zin!', 'een-lange-geheime-zio']) {
    assert.equal((await call(env, '/api/state', { passcode })).status, 401, passcode);
  }
  assert.equal((await call(env, '/api/state', { passcode: 'een-lange-geheime-zin' })).status, 200);

  // Cloudflare's rate limiter says no: nothing is checked or returned, not even for the right passcode.
  const seen = [];
  const limited = { ...env, API_LIMITER: { async limit({ key }) { seen.push(key); return { success: false }; } } };
  assert.equal((await call(limited, '/api/state', { passcode: 'een-lange-geheime-zin' })).status, 429);
  assert.equal(seen.length, 1);
});

test('untilIso and dealExpired read end dates without a year', () => {
  const now = new Date('2026-12-07T10:00:00Z');
  assert.equal(untilIso('13 dec', now), '2026-12-13');
  assert.equal(untilIso('until 3 december', now), '2026-12-03');
  assert.equal(untilIso('5 jan', now), '2027-01-05');
  assert.equal(untilIso('1 mrt', new Date('2026-12-30T10:00:00Z')), '2027-03-01');
  assert.equal(untilIso('', now), null);
  assert.equal(untilIso('volgende week', now), null);
  assert.equal(untilIso('31 feb', now), null);
  assert.equal(untilIso('32 dec', now), null);
  assert.equal(untilIso('24-12-2026', now), '2026-12-24');
  assert.equal(untilIso('24/12/2026', now), '2026-12-24');
  assert.equal(untilIso('24-12', now), '2026-12-24');
  assert.equal(dealExpired({ until: '6 dec' }, now), true);
  assert.equal(dealExpired({ until: '24-12-2026' }, now), false);
  assert.equal(dealExpired({ until: '7 dec' }, now), false, 'still valid on its last day');
  assert.equal(dealExpired({ until: '13 dec' }, now), false);
  assert.equal(dealExpired({}, now), false);
});

test('daily check: kept old acties drop out once their end date has passed', async () => {
  const env = fakeEnv();
  const good = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200, 'https://dirk.test/a': 200 } });
  const endingSoon = async (url, options = {}) => {
    const res = await good.fetchFn(url, options);
    if (!String(url).startsWith('https://generativelanguage.googleapis.com')) return res;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text || text.includes('Task 1')) return Response.json(data);
    const answer = JSON.parse(text);
    for (const deal of answer.deals || []) if (deal.name === 'AH Kipfilet') deal.until = '13 dec';
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
  };
  await run({ env: SETTINGS, fetchFn: endingSoon, sources: SOURCES, now: new Date('2026-12-10T05:00:00Z'), ...quiet });
  const bad = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200 } });
  // Four days later: young enough to keep, but "AH Kipfilet" ended on 13 dec.
  const kept = await run({ env: SETTINGS, fetchFn: bad.fetchFn, sources: SOURCES, now: new Date('2026-12-14T05:00:00Z'), ...quiet });
  assert.equal(kept.ok, false);
  const { results } = await (await call(env, '/api/state')).json();
  const dirk = results.deals.filter((d) => d.store === 'dirk');
  assert.equal(dirk.length, 2);
  assert.ok(!dirk.some((d) => d.name === 'AH Kipfilet'));
  assert.equal(results.stores.dirk.stale, true);
  assert.equal(results.stores.dirk.count, 2);
});

test('daily check: a store whose main page failed is marked partial, not up to date', async () => {
  const sources = { dirk: { name: 'Dirk', pages: ['https://dirk.test/a', 'https://dirk.test/b'], fallback: [] } };
  const env = fakeEnv();
  const mainFails = fakeInternet({ env, pages: { 'https://dirk.test/b': 200 } });
  const r1 = await run({ env: SETTINGS, fetchFn: mainFails.fetchFn, sources, ...quiet });
  assert.equal(r1.report.stores.dirk.ok, true);
  assert.equal(r1.report.stores.dirk.partial, true);
  const saved = (await (await call(env, '/api/state')).json()).results;
  assert.equal(saved.stores.dirk.partial, true);

  // A missing second page (next week's folder not out yet) is normal.
  const laterFails = fakeInternet({ env, pages: { 'https://dirk.test/a': 200 } });
  const r2 = await run({ env: SETTINGS, fetchFn: laterFails.fetchFn, sources, ...quiet });
  assert.equal(r2.report.stores.dirk.partial, false);
});

// ---- weekly plan ----
import {
  parseEuro, dealFactor, weekStart, cleanPlan, splitWeek, bestDeals, totals, guessCategory, cartText,
} from '../public/plan.js';

test('plan: prices and actie discounts are read roughly right', () => {
  assert.equal(parseEuro('€ 2,49'), 2.49);
  assert.equal(parseEuro('3,-'), 3);
  assert.equal(parseEuro('geen'), null);
  assert.equal(dealFactor('1+1 gratis'), 0.5);
  assert.equal(dealFactor('2e halve prijs'), 0.75);
  assert.equal(dealFactor('25% korting'), 0.75);
  assert.equal(dealFactor('2 voor 5,00'), 1);
  assert.equal(dealFactor('2 voor 5,00', 3), 0.833);
  assert.equal(dealFactor('4 VOOR 7.99', 2.5), 0.799);
});

test('plan: on Sunday you plan the week that starts tomorrow', () => {
  assert.equal(weekStart(new Date('2026-12-19T10:00:00Z')), '2026-12-14'); // Saturday
  assert.equal(weekStart(new Date('2026-12-20T10:00:00Z')), '2026-12-21'); // Sunday
  assert.equal(weekStart(new Date('2026-12-21T10:00:00Z')), '2026-12-21'); // Monday
});

test('plan: cleanPlan fills defaults and drops junk', () => {
  const p = cleanPlan({
    staples: { Kipfilet: { qty: '2', store: 'jumbo', cat: 'x', price: -1, stockUp: 1 } },
    week: { start: 'nope', dinners: ['Fajitas', 42], moved: { kipfilet: 'ah', melk: 'dirk' }, extra: [{ name: 'Wraps', store: 'ah' }, { name: '' }] },
    settings: { target: 'abc' },
    spend: [{ week: '2026-12-14', ah: 120, vomar: '95,50' }, { week: 'bad' }],
  }, new Date('2026-12-20T10:00:00Z'));
  assert.deepEqual(p.staples.kipfilet, { cat: 'protein', qty: 2, store: 'cheapest', price: null, stockUp: true });
  assert.equal(p.week.start, '2026-12-21');
  assert.equal(p.week.dinners.length, 7);
  assert.equal(p.week.dinners[0], 'Fajitas');
  assert.equal(p.week.dinners[1], '');
  assert.deepEqual(p.week.moved, { kipfilet: 'ah' });
  assert.equal(p.week.extra.length, 1);
  assert.equal(p.settings.target, 290);
  assert.deepEqual(p.spend, [{ week: '2026-12-14', ah: 120, vomar: 95.5, other: 0 }]);
});

test('plan: the split follows the store choice, the acties and one-tap moves', () => {
  const deals = [
    { store: 'ah', name: 'AH Kipfilet', deal: '1+1 gratis' },
    { store: 'vomar', name: 'Vomar Kipfilet', deal: '25% korting' },
    { store: 'vomar', name: 'Bananen', deal: '2e halve prijs' },
  ];
  const found = [{ item: 'Kipfilet', deal: 0 }, { item: 'Kipfilet', deal: 1 }, { item: 'Bananen', deal: 2 }];
  const plan = cleanPlan({
    staples: {
      kipfilet: { cat: 'protein', qty: 2, store: 'cheapest', price: 5, stockUp: true },
      bananen: { cat: 'produce', qty: 2, store: 'vomar', price: 2 },
      melk: { cat: 'dairy', qty: 6, store: 'ah', price: 1 },
      koffie: { cat: 'pantry', qty: 1, store: 'ah' },
      zout: { cat: 'pantry', qty: 0, store: 'ah' },
    },
    week: { extra: [{ name: 'Wraps', store: 'vomar', meal: 'Fajitas' }], skip: [] },
  });
  const best = bestDeals(found, deals);
  let { ah, vomar } = splitWeek(['Kipfilet', 'Bananen', 'Melk', 'Koffie', 'Zout'], plan, best);
  assert.deepEqual(ah.map((l) => l.name), ['Melk', 'Kipfilet', 'Koffie']); // walking order: dairy, protein, pantry
  assert.deepEqual(vomar.map((l) => l.name), ['Bananen', 'Wraps']);
  const kip = ah.find((l) => l.name === 'Kipfilet');
  assert.equal(kip.est, 5); // 2 × €5 at 1+1
  assert.equal(kip.stockUp, true);
  assert.equal(kip.otherDeal.store, 'vomar');
  assert.deepEqual(totals(ah), { sum: 11, unknown: 1 });
  assert.match(cartText(ah), /2× Kipfilet \(Bonus: AH Kipfilet, 1\+1 gratis\)/);

  plan.week.moved.kipfilet = 'vomar';
  plan.week.skip = ['melk'];
  ({ ah, vomar } = splitWeek(['Kipfilet', 'Bananen', 'Melk', 'Koffie'], plan, best));
  assert.deepEqual(ah.map((l) => l.name), ['Koffie']);
  assert.equal(vomar.find((l) => l.name === 'Kipfilet').est, 7.5); // 2 × €5 at 25% off
});

test('plan: categories are guessed from the name', () => {
  assert.equal(guessCategory('Halfvolle melk'), 'dairy');
  assert.equal(guessCategory('Bananen'), 'produce');
  assert.equal(guessCategory('Toiletpapier'), 'household');
  assert.equal(guessCategory('Iets raars'), 'other');
  assert.equal(guessCategory('Pindakaas'), 'kids');
  assert.equal(guessCategory('Tomatenblokjes'), 'pantry');
  assert.equal(guessCategory('Appelsap'), 'pantry');
});

test('worker: saves and cleans the weekly plan, and returns it with the state', async () => {
  const env = fakeEnv();
  const empty = await (await call(env, '/api/state')).json();
  assert.equal(empty.plan.settings.target, 290);
  const res = await call(env, '/api/plan', { method: 'PUT', body: { staples: { melk: { qty: 6, store: 'ah' } }, week: { checked: ['vomar|melk'] } } });
  assert.equal(res.status, 200);
  const state = await (await call(env, '/api/state')).json();
  assert.equal(state.plan.staples.melk.qty, 6);
  assert.deepEqual(state.plan.week.checked, ['vomar|melk']);
  assert.equal((await call(env, '/api/plan', { method: 'PUT', body: undefined })).status, 400);
});

test('live matching: Dutch compound false positives stay out, kip still finds kipfilet', async () => {
  const { dealMatchesItem } = await import('../public/match.js');
  assert.equal(dealMatchesItem({ name: 'Pindakaas' }, 'kaas'), false);
  assert.equal(dealMatchesItem({ name: 'AH Pindakaas' }, 'kaas'), false);
  assert.equal(dealMatchesItem({ name: 'AH Tandpasta' }, 'pasta'), false);
  assert.equal(dealMatchesItem({ name: 'AH Graham crackers' }, 'ham'), false);
  assert.equal(dealMatchesItem({ name: 'AH Kipfilet' }, 'kip'), true);
  assert.equal(dealMatchesItem({ name: 'AH Scharrelkipfilet' }, 'kipfilet'), true);
  assert.equal(dealMatchesItem({ name: 'AH Kaas jong belegen' }, 'kaas'), true);
  assert.equal(dealMatchesItem({ name: 'AH Smeerkaas' }, 'kaas'), true);
});

test('schemaDeals reads Dirk ItemList offers from the page', async () => {
  const { schemaDeals } = await import('../scripts/lib.mjs');
  const html = `<script type="application/ld+json">${JSON.stringify({
    '@graph': [{ '@type': 'ItemList', itemListElement: [
      { item: { name: 'Granaatappel', offers: { price: 1.29 } } },
      { item: { name: 'Campina yoghurt', offers: { price: 1.69 } } },
      { item: { name: 'Actie kipfilet', offers: { price: 8.49 } } },
    ] }],
  })}</script>`;
  const deals = schemaDeals(html);
  assert.equal(deals.length, 3);
  assert.equal(deals[0].name, 'Granaatappel');
  assert.equal(deals[0].price, '€ 1,29');
  assert.deepEqual(schemaDeals('<html></html>'), []);
});

test('plan: impossible calendar dates are rejected', () => {
  const p = cleanPlan({ week: { start: '2026-13-40' }, spend: [{ week: '2026-02-31', ah: 10 }] }, new Date('2026-12-20T10:00:00Z'));
  assert.equal(p.week.start, '2026-12-21');
  assert.deepEqual(p.spend, []);
});

test('worker: rejects results with the wrong field types and keeps a valid payload', async () => {
  const env = fakeEnv();
  assert.equal((await call(env, '/api/results', { method: 'PUT', body: { deals: [], matches: 'nope' } })).status, 400);
  assert.equal((await call(env, '/api/results', { method: 'PUT', body: { deals: 'nope', matches: [] } })).status, 400);
  const ok = await call(env, '/api/results', {
    method: 'PUT',
    body: {
      deals: [{ store: 'ah', name: 'Kipfilet', deal: '1+1', price: '', from: '', until: '13 dec' }],
      matches: [{ item: 'Kipfilet', deal: 0 }],
      meals: [{ title: 'Kip', why: 'actie', uses: [0] }],
      stores: { ah: { ok: true, count: 1 } },
    },
  });
  assert.equal(ok.status, 200);
  const state = await (await call(env, '/api/state')).json();
  assert.equal(state.results.deals[0].name, 'Kipfilet');
  assert.deepEqual(state.results.matches, [{ item: 'Kipfilet', deal: 0 }]);
});

test('worker: stale list or plan writes get 409, and a missing rate limiter is refused', async () => {
  const env = fakeEnv();
  await call(env, '/api/list', { method: 'PUT', body: { products: ['Melk'], meals: [] } });
  const first = await (await call(env, '/api/state')).json();
  const stale = await call(env, '/api/list', { method: 'PUT', body: { products: ['Kaas'], meals: [], updatedAt: 'yesterday' } });
  assert.equal(stale.status, 409);
  const fresh = await call(env, '/api/list', { method: 'PUT', body: { products: ['Kaas'], meals: [], updatedAt: first.list.updatedAt } });
  assert.equal(fresh.status, 200);

  await call(env, '/api/plan', { method: 'PUT', body: { staples: { melk: { qty: 2 } } } });
  const planState = await (await call(env, '/api/state')).json();
  assert.equal((await call(env, '/api/plan', { method: 'PUT', body: { staples: { melk: { qty: 3 } }, updatedAt: 'old' } })).status, 409);
  assert.equal((await call(env, '/api/plan', { method: 'PUT', body: { staples: { melk: { qty: 3 } }, updatedAt: planState.plan.updatedAt } })).status, 200);

  const noLimiter = { ...env, API_LIMITER: undefined };
  assert.equal((await call(noLimiter, '/api/state')).status, 503);
});

test('worker: API answers carry security headers', async () => {
  const res = await call(fakeEnv(), '/api/state');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});

test('daily check: expired deals from a fresh read are not saved', async () => {
  const env = fakeEnv();
  const net = fakeInternet({ env, pages: { 'https://ah.test/bonus': 200, 'https://dirk.test/a': 200 } });
  const fetchFn = async (url, options = {}) => {
    if (String(url).startsWith('https://generativelanguage.googleapis.com')) {
      const prompt = JSON.parse(options.body).contents[0].parts[0].text;
      if (!prompt.includes('Task 1')) {
        return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ deals: [
          { name: 'Oude kip', deal: '1+1', until: '6 dec' },
          { name: 'Verse kip', deal: '1+1', until: '13 dec' },
          { name: 'Verse yoghurt', deal: '25%', until: '13 dec' },
          { name: 'Verse melk', price: '€ 1,00', until: '13 dec' },
        ] }) }] } }] });
      }
    }
    return net.fetchFn(url, options);
  };
  const { ok, report } = await run({ env: SETTINGS, fetchFn, sources: SOURCES, now: new Date('2026-12-10T08:00:00Z'), ...quiet });
  assert.equal(ok, true);
  assert.equal(report.stores.ah.count, 3);
  const { results } = await (await call(env, '/api/state')).json();
  assert.ok(!results.deals.some((d) => d.name === 'Oude kip'));
  assert.equal(results.deals.filter((d) => d.store === 'ah').length, 3);
});

