// Actietracker — Cloudflare Worker.
// Serves the page and stores two things in KV:
//   "list"    -> the products and meals the household usually buys/eats
//   "results" -> the outcome of the latest folder check (written by the GitHub job)
//   "plan"    -> the weekly plan: staple details, this week's lists and dinners, settings, spend history
// Every /api/ call needs the passcode (Worker secret APP_PASSCODE).

import { cleanPlan } from '../public/plan.js';

const MAX_ITEMS = 200;
const MAX_ITEM_LENGTH = 80;
const MAX_RESULTS_BYTES = 2_000_000;
const MAX_DEALS = 2_000;
const MAX_MATCHES = 2_000;
const MAX_MEALS = 20;

const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

const withSecurity = (response) => {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

const json = (data, status = 200) =>
  withSecurity(new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  }));

// Compare two secrets without leaking where they differ or how long the real one is:
// both are hashed to the same length first, then compared in full.
async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]).then((d) => d.map((buf) => new Uint8Array(buf)));
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function passcodeFrom(request) {
  const header = request.headers.get('authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

const clip = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// Trim, drop empties and duplicates (case-insensitive), cap sizes.
export function cleanItems(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const item = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_ITEM_LENGTH);
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

// "Not this actie for this product" rules. Only kept for items that are still on the list.
export function cleanBlocked(input, items) {
  if (!Array.isArray(input)) return [];
  const onList = new Set(items.map((i) => i.toLowerCase()));
  const text = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 160) : '');
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    const item = text(raw?.item);
    const word = text(raw?.word).toLowerCase();
    const name = text(raw?.name).toLowerCase();
    if (!onList.has(item.toLowerCase()) || (!word && !name)) continue;
    const rule = word ? { item, word } : { item, name };
    const key = JSON.stringify(rule).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(rule);
    if (out.length >= 500) break;
  }
  return out;
}

// Keep only a well-formed results object. Wrong field types are rejected by the caller.
export function cleanResults(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (body.deals != null && !Array.isArray(body.deals)) return null;
  if (body.matches != null && !Array.isArray(body.matches)) return null;
  if (body.meals != null && !Array.isArray(body.meals)) return null;
  if (body.stores != null && (typeof body.stores !== 'object' || Array.isArray(body.stores))) return null;

  const deals = [];
  for (const raw of body.deals || []) {
    if (!raw || typeof raw !== 'object') continue;
    const deal = {
      store: clip(raw.store, 20),
      name: clip(raw.name, 160),
      deal: clip(raw.deal, 80),
      price: clip(raw.price, 40),
      from: clip(raw.from, 20),
      until: clip(raw.until, 20),
    };
    if (!deal.store || !deal.name) continue;
    deals.push(deal);
    if (deals.length >= MAX_DEALS) break;
  }

  const matches = [];
  for (const raw of body.matches || []) {
    if (!raw || typeof raw !== 'object') continue;
    const item = clip(raw.item, MAX_ITEM_LENGTH);
    const deal = raw.deal;
    if (!item || !Number.isInteger(deal) || deal < 0 || deal >= deals.length) continue;
    matches.push({ item, deal });
    if (matches.length >= MAX_MATCHES) break;
  }

  const meals = [];
  for (const raw of body.meals || []) {
    if (!raw || typeof raw !== 'object') continue;
    const title = clip(raw.title, 80);
    if (!title) continue;
    const uses = [...new Set((Array.isArray(raw.uses) ? raw.uses : []).filter((i) => Number.isInteger(i) && i >= 0 && i < deals.length))].slice(0, 8);
    meals.push({ title, why: clip(raw.why, 240), uses });
    if (meals.length >= MAX_MEALS) break;
  }

  const stores = {};
  if (body.stores && typeof body.stores === 'object') {
    for (const [key, raw] of Object.entries(body.stores).slice(0, 10)) {
      if (!raw || typeof raw !== 'object') continue;
      stores[clip(key, 20)] = {
        ok: Boolean(raw.ok),
        count: Number.isFinite(raw.count) ? raw.count : 0,
        source: clip(raw.source, 80),
        stale: Boolean(raw.stale),
        partial: Boolean(raw.partial),
        readAt: clip(raw.readAt, 40),
      };
    }
  }

  return {
    updatedAt: clip(body.updatedAt, 40),
    checkedAt: clip(body.checkedAt, 40),
    stores,
    deals,
    matches,
    meals,
  };
}

async function readJson(env, key, fallback) {
  const value = await env.KV.get(key, 'json');
  return value ?? fallback;
}

function staleWrite(before, body) {
  return Boolean(before?.updatedAt) && body?.updatedAt !== before.updatedAt;
}

async function handleApi(request, env, path) {
  if (!env.APP_PASSCODE) {
    return json({ error: 'Passcode is not set up yet (APP_PASSCODE secret missing).' }, 503);
  }
  // Rate limiting is required: a missing binding must not silently turn guessing protection off.
  if (!env.API_LIMITER) {
    return json({ error: 'Rate limiter is not set up (API_LIMITER binding missing).' }, 503);
  }
  const key = request.headers.get('cf-connecting-ip') || 'unknown';
  const { success } = await env.API_LIMITER.limit({ key });
  if (!success) return json({ error: 'Too many tries. Wait a minute and try again.' }, 429);

  if (!(await sameSecret(passcodeFrom(request), env.APP_PASSCODE))) {
    return json({ error: 'Wrong passcode.' }, 401);
  }

  if (path === '/api/state' && request.method === 'GET') {
    const [list, results, plan] = await Promise.all([
      readJson(env, 'list', { products: [], meals: [] }),
      readJson(env, 'results', null),
      readJson(env, 'plan', null),
    ]);
    return json({
      list,
      results: results ? cleanResults(results) : null,
      plan: { ...cleanPlan(plan), updatedAt: plan?.updatedAt || null },
    });
  }

  if (path === '/api/list' && request.method === 'PUT') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Invalid data.' }, 400);
    }
    const products = cleanItems(body?.products);
    const meals = cleanItems(body?.meals);
    // An older copy of the page does not send the rules: keep the saved ones then.
    const before = await readJson(env, 'list', {});
    if (staleWrite(before, body)) {
      return json({ error: 'The list was changed on another device.', list: before }, 409);
    }
    const list = {
      products,
      meals,
      blocked: cleanBlocked(Array.isArray(body?.blocked) ? body.blocked : before.blocked, [...products, ...meals]),
      updatedAt: new Date().toISOString(),
    };
    await env.KV.put('list', JSON.stringify(list));
    return json({ list });
  }

  if (path === '/api/plan' && request.method === 'PUT') {
    const text = await request.text();
    if (text.length > 200_000) return json({ error: 'Plan too large.' }, 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ error: 'Invalid data.' }, 400);
    }
    const before = await readJson(env, 'plan', null);
    if (staleWrite(before, body)) {
      return json({ error: 'The plan was changed on another device.', plan: { ...cleanPlan(before), updatedAt: before.updatedAt } }, 409);
    }
    const plan = { ...cleanPlan(body), updatedAt: new Date().toISOString() };
    await env.KV.put('plan', JSON.stringify(plan));
    return json({ plan });
  }

  if (path === '/api/results' && request.method === 'PUT') {
    const text = await request.text();
    if (text.length > MAX_RESULTS_BYTES) return json({ error: 'Results too large.' }, 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ error: 'Invalid data.' }, 400);
    }
    const results = cleanResults(body);
    if (!results) return json({ error: 'Invalid data.' }, 400);
    await env.KV.put('results', JSON.stringify(results));
    return json({ ok: true });
  }

  return json({ error: 'Not found.' }, 404);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, pathname);
      } catch (err) {
        return json({ error: 'Something went wrong on the server.' }, 500);
      }
    }
    if (env.ASSETS) return withSecurity(await env.ASSETS.fetch(request));
    return withSecurity(new Response('Not found', { status: 404 }));
  },
};
