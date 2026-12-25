// The politicoins economy (economy.js) on a real server with a memory store:
// the guards of every route, the shop, the Politibox with an injected roll,
// the per-account rate limit, friends' stats and the admin's coin grant; then
// settleRace, ownedOf and normaliseStats on their own.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';

import { BOX_BUNDLE, BOX_PRICE, DAILY_COINS, EVERYTHING, GOAL_COINS, GOAL_XP, LEVEL_UP_COINS, PICKUP_CAP, PITY_AT, RACE_COINS, REFUND, SOLO_DAILY_COINS, TRAIL_PRICE, levelUpCoins, streakCoins } from '../../game/src/engine/catalog.js';
import { STARTERS } from '../../game/src/engine/progress.js';
import { hashPassword } from './accounts.js';
import { ensureAdmin } from './admin.js';
import { levelUpBonus, normaliseStats, ownedOf, RECENT_DROPS, settleRace, utcDay } from './economy.js';
import { startServer } from './server.js';
import { openFileStore } from './store.js';

function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const seen = []; const waiters = [];
  ws.on('message', raw => {
    const m = JSON.parse(String(raw)); seen.push(m);
    for (const w of [...waiters]) if (w.test(m)) { waiters.splice(waiters.indexOf(w), 1); w.ok(m); }
  });
  const open = new Promise(ok => ws.once('open', ok));
  return {
    seen, open,
    send: m => ws.send(JSON.stringify(m)),
    next: (test, ms = 2000) => new Promise((ok, ko) => {
      const hit = seen.find(test); if (hit) { seen.splice(seen.indexOf(hit), 1); return ok(hit); }
      const w = { test, ok: m => { clearTimeout(timer); seen.splice(seen.indexOf(m), 1); ok(m); } };
      const timer = setTimeout(() => ko(new Error('timed out waiting for a message')), ms);
      waiters.push(w);
    }),
    close: () => ws.close(),
  };
}

// The Politibox draws from this queue, then 0.5 (a 40-coin drop) once it is empty.
const rolls = [];
const rng = () => (rolls.length ? rolls.shift() : 0.5);

let srv, store, adminPw;
beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kr-eco-')); writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  adminPw = randomBytes(12).toString('hex');
  const admin = { user: 'rida', hash: await hashPassword(adminPw) };
  store = openFileStore(null);
  await ensureAdmin(store, admin, () => {});
  srv = await startServer({ port: 0, host: '127.0.0.1', staticDir: dir, runRace: () => ({ input() {}, leave() {}, stop() {} }), store, loginTries: 1000, admin, rng });
});
afterAll(() => srv.close());

const url = p => `http://127.0.0.1:${srv.port}${p}`;
const headers = token => ({ 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) });
const post = (p, body, token) => fetch(url(p), { method: 'POST', headers: headers(token), body: JSON.stringify(body) });
const get = (p, token) => fetch(url(p), { headers: headers(token) });
let seq = 0;
/** A fresh account: name, token, id, and optionally coins and experience granted straight in the store. */
/** A fresh account. Unless `firstBox`, it is past its free first Politibox (catalog.js boxPrice), so every box has its price. */
async function account({ coins = 0, xp = 0, prefix = 'Eco', firstBox = false } = {}) {
  const name = prefix + (++seq);
  const j = await (await post('/api/register', { name, password: 'secret1' })).json();
  if (!firstBox) await store.setStats(j.profile.id, { boxes: 1 });
  if (coins) await store.addCoins(j.profile.id, coins);
  if (xp) await store.addXp(j.profile.id, xp);
  return { name, token: j.token, id: j.profile.id };
}
const adminToken = async () => (await (await post('/api/login', { name: 'rida', password: adminPw })).json()).token;

describe('every economy route', () => {
  it('answers 401 without a session, on every route', async () => {
    for (const [method, path] of [['POST', '/api/shop/char'], ['POST', '/api/shop/part'], ['POST', '/api/box/open'], ['GET', '/api/stats/friends']]) {
      for (const token of [undefined, 'forged']) {
        const r = await fetch(url(path), { method, headers: headers(token), body: method === 'POST' ? '{}' : undefined });
        expect(r.status, method + ' ' + path).toBe(401);
        expect((await r.json()).error).toBe('Session expirée.');
      }
    }
  });

  it('refuses a body that is not JSON, too large, or unreadable', async () => {
    const u = await account();
    const r415 = await fetch(url('/api/shop/char'), { method: 'POST', headers: { authorization: 'Bearer ' + u.token, 'content-type': 'text/plain' }, body: '{"id":"lucie"}' });
    expect(r415.status).toBe(415);
    expect((await post('/api/shop/char', { id: 'lucie', pad: 'x'.repeat(1100) }, u.token)).status).toBe(413);
    const bad = await fetch(url('/api/box/open'), { method: 'POST', headers: headers(u.token), body: '{not json' });
    expect(bad.status).toBe(400);
    expect((await post('/api/box/open', [1, 2], u.token)).status).toBe(400);
    expect((await fetch(url('/api/shop/char'), { method: 'OPTIONS' })).status).toBe(204);      // the preflight of another origin
  });

  it('caps shop and box calls at 30 a minute per account, not per server', async () => {
    const u = await account(), other = await account();
    for (let i = 0; i < 30; i++) expect((await post('/api/box/open', {}, u.token)).status).toBe(402);
    const r = await post('/api/shop/char', { id: 'lucie' }, u.token);
    expect(r.status).toBe(429);
    expect((await r.json()).error).toBe('Doucement sur la caisse.');
    expect((await post('/api/box/open', {}, other.token)).status).toBe(402);
    expect((await get('/api/stats/friends', u.token)).status).toBe(200);                 // reading is not shopping
  });
});

describe('the shop', () => {
  it('sells a candidate at its price once its level is reached, once', async () => {
    const u = await account({ coins: 299 });
    const low = await post('/api/shop/char', { id: 'lucie' }, u.token);
    expect(low.status).toBe(403);
    expect((await low.json()).error).toBe('Niveau 2 requis.');
    await store.addXp(u.id, 120);                                                        // level 2
    const poor = await post('/api/shop/char', { id: 'lucie' }, u.token);
    expect(poor.status).toBe(402);
    expect((await poor.json()).error).toBe('Pas assez de politicoins.');
    await store.addCoins(u.id, 1);
    const ok = await post('/api/shop/char', { id: 'lucie' }, u.token);
    expect(ok.status).toBe(200);
    const j = await ok.json();
    expect(j.bought).toEqual({ kind: 'char', id: 'lucie', price: 300 });
    expect(j.profile.coins).toBe(0);
    expect(j.profile.owned.chars).toEqual(['lucie']);
    expect(j.profile.unlocked).toEqual([...STARTERS, 'lucie']);
    expect(j.profile.stats).toMatchObject({ coinsSpent: 300 });
    await store.addCoins(u.id, 300);
    const again = await post('/api/shop/char', { id: 'lucie' }, u.token);
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe('Déjà à vous.');
    expect((await store.user(u.id)).coins).toBe(300);
  });

  it('refuses an unknown candidate and a starter', async () => {
    const u = await account({ coins: 10_000, xp: 5000 });
    for (const id of ['nobody', '__proto__', 7, null]) {
      const r = await post('/api/shop/char', { id }, u.token);
      expect(r.status).toBe(400);
      expect((await r.json()).error).toBe('Candidat inconnu.');
    }
    expect((await post('/api/shop/char', { id: 'victor' }, u.token)).status).toBe(409);
  });

  it('charges once when two purchases of the same candidate race each other', async () => {
    const u = await account({ coins: 600, xp: 120 });
    const statuses = (await Promise.all([post('/api/shop/char', { id: 'lucie' }, u.token), post('/api/shop/char', { id: 'lucie' }, u.token)])).map(r => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    expect((await store.user(u.id)).coins).toBe(300);
  });

  it('sells a part option, never a common one', async () => {
    const u = await account({ coins: 200 });
    const common = await post('/api/shop/part', { category: 'wheels', value: 'classic' }, u.token);
    expect(common.status).toBe(400);
    expect((await common.json()).error).toBe('Cette option est gratuite.');
    for (const body of [{ category: 'wheels', value: 'square' }, { category: 'roof', value: 'gold' }, { category: 'wheels' }, { category: ['wheels'], value: 'gold' }]) {
      const r = await post('/api/shop/part', body, u.token);
      expect(r.status).toBe(400);
      expect((await r.json()).error).toBe('Option inconnue.');
    }
    expect((await post('/api/shop/part', { category: 'wheels', value: 'gold' }, u.token)).status).toBe(402);   // mythic: 400
    const ok = await post('/api/shop/part', { category: 'wheels', value: 'chrome' }, u.token);                 // rare: 150
    expect(ok.status).toBe(200);
    const j = await ok.json();
    expect(j.bought).toEqual({ kind: 'part', key: 'wheels:chrome', price: 150 });
    expect(j.profile).toMatchObject({ coins: 50, owned: { parts: ['wheels:chrome'] } });
    await store.addCoins(u.id, 150);
    expect((await post('/api/shop/part', { category: 'wheels', value: 'chrome' }, u.token)).status).toBe(409);
  });

  it('lets a player in a lobby drive a candidate the moment it is bought', async () => {
    const u = await account({ coins: 300, xp: 120 });
    const c = client(srv.port); await c.open;
    c.send({ t: 'hello', protocol: 5, token: u.token }); await c.next(m => m.t === 'welcome');
    c.send({ t: 'create' }); await c.next(m => m.t === 'room' && m.room.players.length === 1);
    c.send({ t: 'set', charId: 'lucie' });
    expect((await c.next(m => m.t === 'error')).msg).toMatch(/débloqué/);                  // level 2 reached, not bought yet
    expect((await post('/api/shop/char', { id: 'lucie' }, u.token)).status).toBe(200);
    await c.next(m => m.t === 'profile');
    c.send({ t: 'set', charId: 'lucie' });
    await c.next(m => m.t === 'room' && m.room.players[0].charId === 'lucie');
    c.close();
  });

  it('gives the admin nothing to buy: it owns everything', async () => {
    const token = await adminToken();
    expect((await post('/api/shop/char', { id: 'thierry' }, token)).status).toBe(409);
    expect((await post('/api/shop/part', { category: 'skin', value: 'flames' }, token)).status).toBe(409);
  });
});

describe('the trails on sale (D11)', () => {
  it('sells a trail at its grade’s price, once, and never the plain one', async () => {
    expect(TRAIL_PRICE).toEqual({ common: 0, rare: 1500, mythic: 2500, incredible: 4000 });
    const u = await account({ coins: TRAIL_PRICE.incredible + TRAIL_PRICE.rare - 1 });
    const none = await post('/api/shop/part', { category: 'trail', value: 'none' }, u.token);
    expect(none.status).toBe(400);
    expect((await post('/api/shop/part', { category: 'trail', value: 'warp' }, u.token)).status).toBe(400);   // unknown
    const r = await post('/api/shop/part', { category: 'trail', value: 'laser' }, u.token);
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.bought).toEqual({ kind: 'trail', key: 'laser', price: TRAIL_PRICE.incredible });
    expect(j.profile.owned).toEqual({ chars: [], parts: [], trails: ['laser'] });
    expect(j.profile.coins).toBe(TRAIL_PRICE.rare - 1);
    expect(j.profile.stats.coinsSpent).toBe(TRAIL_PRICE.incredible);
    expect((await post('/api/shop/part', { category: 'trail', value: 'laser' }, u.token)).status).toBe(409);   // owned
    const short = await post('/api/shop/part', { category: 'trail', value: 'ribbon' }, u.token);             // one politicoin short
    expect(short.status).toBe(402);
    expect((await store.user(u.id)).coins).toBe(TRAIL_PRICE.rare - 1);
  });
});

describe('the Politibox', () => {
  it('gives an account its first box, opened alone, and charges every one after', async () => {
    const u = await account({ firstBox: true });
    expect((await post('/api/box/open', { count: 5 }, u.token)).status).toBe(402);   // the bundle is never free
    const j = await (await post('/api/box/open', {}, u.token)).json();
    expect(j.drop).toEqual({ kind: 'coins', amount: 40 });
    expect(j.profile).toMatchObject({ coins: 40, stats: { boxes: 1, coinsSpent: 0, coinsEarned: 40 } });
    expect((await post('/api/box/open', {}, u.token)).status).toBe(402);             // 40 politicoins do not buy the second
    expect((await store.user(u.id)).coins).toBe(40);
  });

  it('gives the free box once, however many requests ask for it at the same time', async () => {
    const u = await account({ firstBox: true });
    const all = await Promise.all([post('/api/box/open', {}, u.token), post('/api/box/open', {}, u.token), post('/api/box/open', {}, u.token)]);
    // the others are refused: an opening already under way (409), or, once it is done, 40 politicoins for a box at 120 (402)
    expect(all.map(r => r.status).filter(c => c === 200)).toHaveLength(1);
    expect(all.every(r => [200, 402, 409].includes(r.status))).toBe(true);
    expect((await store.user(u.id)).stats.boxes).toBe(1);
  });

  it('guarantees a part or a trail the account lacks after eleven boxes of politicoins in a row', async () => {
    expect(PITY_AT).toBe(12);
    const u = await account({ coins: 3 * BOX_BUNDLE.price + 2 * BOX_PRICE });
    for (let i = 0; i < 2; i++) expect((await (await post('/api/box/open', { count: 5 }, u.token)).json()).drops.every(d => d.kind === 'coins')).toBe(true);
    let j = await (await post('/api/box/open', {}, u.token)).json();                  // the eleventh: still politicoins
    expect(j.drop.kind).toBe('coins');
    expect(j.profile.stats.pity).toBe(11);
    rolls.push(0.5, 0);                                                               // would be politicoins: the guarantee gives the first part of the pool
    j = await (await post('/api/box/open', {}, u.token)).json();
    expect(j.drop).toEqual({ kind: 'part', id: 'wheels:chrome', grade: 'rare', duplicate: false, refund: 0, guaranteed: true });
    expect(j.profile.owned.parts).toEqual(['wheels:chrome']);
    expect(j.profile.stats.pity).toBe(0);
    // the counter runs through a bundle, and the guaranteed part is one the account lacks
    await store.setStats(u.id, { ...(await store.user(u.id)).stats, pity: 9 });
    rolls.push(0.5, 0.5, 0.5, 0.5, 0.5, 0);
    j = await (await post('/api/box/open', { count: 5 }, u.token)).json();
    expect(j.drops.map(d => d.kind)).toEqual(['coins', 'coins', 'part', 'coins', 'coins']);
    expect(j.drops[2]).toMatchObject({ duplicate: false, guaranteed: true });
    expect(j.drops[2].id).not.toBe('wheels:chrome');                                  // the first of the pool is owned: the next one comes
    expect(j.profile.stats.pity).toBe(2);
  });

  it('needs its price', async () => {
    const u = await account({ coins: BOX_PRICE - 1 });
    const r = await post('/api/box/open', {}, u.token);
    expect(r.status).toBe(402);
    expect((await store.user(u.id)).coins).toBe(BOX_PRICE - 1);
  });

  it('grants a candidate, a part or a trail, and refunds a duplicate by grade', async () => {
    const u = await account({ coins: 4 * BOX_PRICE });
    rolls.push(0.01, 0);                                     // a candidate, the first of the pool: lucie (common), below its level
    let j = await (await post('/api/box/open', {}, u.token)).json();
    expect(j.drop).toEqual({ kind: 'char', id: 'lucie', grade: 'common', duplicate: false, refund: 0 });
    expect(j.profile.owned.chars).toEqual(['lucie']);
    expect(j.profile.unlocked).toContain('lucie');
    expect(j.profile.coins).toBe(3 * BOX_PRICE);

    rolls.push(0.01, 0);                                     // lucie again: refunded
    j = await (await post('/api/box/open', {}, u.token)).json();
    expect(j.drop).toMatchObject({ kind: 'char', id: 'lucie', duplicate: true, refund: REFUND.common });
    expect(j.profile.coins).toBe(2 * BOX_PRICE + REFUND.common);

    rolls.push(0.03, 0);                                     // a part, the first of the pool: wheels:chrome (rare)
    j = await (await post('/api/box/open', {}, u.token)).json();
    expect(j.drop).toEqual({ kind: 'part', id: 'wheels:chrome', grade: 'rare', duplicate: false, refund: 0 });
    expect(j.profile.owned.parts).toEqual(['wheels:chrome']);

    rolls.push(0.05, 0.99999);                               // the last of that pool: the laser trail (incredible)
    j = await (await post('/api/box/open', {}, u.token)).json();
    expect(j.drop).toEqual({ kind: 'trail', id: 'laser', grade: 'incredible', duplicate: false, refund: 0 });
    expect(j.profile.owned.trails).toEqual(['laser']);
    expect(j.profile.coins).toBe(REFUND.common);
    expect(j.profile.stats).toMatchObject({ boxes: 1 + 4, drops: { char: 2, part: 1, trail: 1, coins: 0 }, coinsSpent: 4 * BOX_PRICE, coinsEarned: REFUND.common });
  });

  it('answers the bundle shape for one box too: drops is the one drop, kept in the recent ring', async () => {
    const u = await account({ coins: BOX_PRICE });
    rolls.push(0.5, 0.86);
    const j = await (await post('/api/box/open', {}, u.token)).json();
    expect(j.drops).toEqual([{ kind: 'coins', amount: 60 }]);
    expect(j.drop).toEqual(j.drops[0]);
    expect(j.profile.stats.recent).toEqual([{ kind: 'coins', amount: 60, at: expect.any(Number) }]);
  });

  it('opens five for the bundle price in one charge, rolling five times, and refuses anything else', async () => {
    expect(BOX_BUNDLE).toEqual({ count: 5, price: 550 });
    const u = await account({ coins: BOX_BUNDLE.price });
    for (const count of [2, 3, 10, '5', 0, -5, null]) {
      expect((await post('/api/box/open', { count }, u.token)).status, String(count)).toBe(400);
    }
    expect((await store.user(u.id)).coins).toBe(BOX_BUNDLE.price);
    // lucie, lucie again (a duplicate inside the bundle), wheels:chrome, the laser trail, 500 coins
    rolls.push(0.01, 0, 0.01, 0, 0.03, 0, 0.05, 0.99999, 0.5, 0.99);
    const j = await (await post('/api/box/open', { count: 5 }, u.token)).json();
    expect(j.drops).toEqual([
      { kind: 'char', id: 'lucie', grade: 'common', duplicate: false, refund: 0 },
      { kind: 'char', id: 'lucie', grade: 'common', duplicate: true, refund: REFUND.common },
      { kind: 'part', id: 'wheels:chrome', grade: 'rare', duplicate: false, refund: 0 },
      { kind: 'trail', id: 'laser', grade: 'incredible', duplicate: false, refund: 0 },
      { kind: 'coins', amount: 500 },
    ]);
    expect(j.drop).toEqual(j.drops[0]);
    expect(j.profile.coins).toBe(REFUND.common + 500);
    expect(j.profile.owned).toEqual({ chars: ['lucie'], parts: ['wheels:chrome'], trails: ['laser'] });
    expect(j.profile.stats).toMatchObject({ boxes: 1 + 5, drops: { char: 2, part: 1, trail: 1, coins: 1 }, coinsSpent: BOX_BUNDLE.price, coinsEarned: REFUND.common + 500 });
    // the ring: newest first
    expect(j.profile.stats.recent.map(d => d.kind)).toEqual(['coins', 'trail', 'part', 'char', 'char']);
    expect(j.profile.stats.recent[0]).toEqual({ kind: 'coins', amount: 500, at: expect.any(Number) });
    expect(j.profile.stats.recent[1]).toEqual({ kind: 'trail', id: 'laser', grade: 'incredible', at: expect.any(Number) });
    expect(j.profile.stats.recent[3]).toEqual({ kind: 'char', id: 'lucie', grade: 'common', at: expect.any(Number) });
    expect(rolls).toEqual([]);
  });

  it('is atomic: one politicoin short of the bundle, nothing is charged, rolled or granted', async () => {
    const u = await account({ coins: BOX_BUNDLE.price - 1 });
    rolls.push(0.01, 0);
    const r = await post('/api/box/open', { count: 5 }, u.token);
    expect(r.status).toBe(402);
    expect((await store.user(u.id)).coins).toBe(BOX_BUNDLE.price - 1);
    expect((await store.user(u.id)).owned).toEqual({ chars: [], parts: [], trails: [] });   // seeded (A-029), nothing granted
    expect(rolls).toEqual([0.01, 0]);
    rolls.length = 0;
    // enough for one box though
    expect((await post('/api/box/open', { count: 1 }, u.token)).status).toBe(200);
  });

  it('keeps the last ten drops only, the newest first, across bundles and single boxes', async () => {
    const u = await account({ coins: 2 * BOX_BUNDLE.price + BOX_PRICE });
    const amounts = [];
    for (let i = 0; i < 2; i++) for (const v of [0.1, 0.55, 0.86, 0.96, 0.99]) { rolls.push(0.5, v); amounts.push([30, 40, 60, 120, 500][[0.1, 0.55, 0.86, 0.96, 0.99].indexOf(v)]); }
    for (let i = 0; i < 2; i++) expect((await post('/api/box/open', { count: 5 }, u.token)).status).toBe(200);
    rolls.push(0.5, 0.86);
    const j = await (await post('/api/box/open', {}, u.token)).json();
    expect(j.profile.stats.boxes).toBe(1 + 11);                                       // the account's free first one, and these
    expect(j.profile.stats.recent).toHaveLength(RECENT_DROPS);
    expect(j.profile.stats.recent.map(d => d.amount)).toEqual([60, ...amounts.slice(-9).reverse()]);
  });

  it('pays every coin tier', async () => {
    const tiers = [[0.1, 30], [0.55, 40], [0.86, 60], [0.96, 120], [0.99, 500]];
    const u = await account({ coins: tiers.length * BOX_PRICE });
    let earned = 0, opened = 0;
    for (const [u2, amount] of tiers) {
      rolls.push(0.5, u2);
      const j = await (await post('/api/box/open', {}, u.token)).json();
      expect(j.drop).toEqual({ kind: 'coins', amount });
      earned += amount; opened++;
      expect(j.profile.coins).toBe((tiers.length - opened) * BOX_PRICE + earned);
    }
    expect((await store.user(u.id)).stats).toMatchObject({ boxes: 1 + 5, drops: { coins: 5 }, coinsEarned: earned, coinsSpent: 5 * BOX_PRICE });
  });

  it('tells the account’s sockets the new balance and inventory', async () => {
    const u = await account({ coins: BOX_PRICE });
    const c = client(srv.port); await c.open;
    c.send({ t: 'hello', protocol: 5, token: u.token }); await c.next(m => m.t === 'welcome');
    rolls.push(0.01, 0.99999);                               // thierry, the last candidate of the pool
    expect((await post('/api/box/open', {}, u.token)).status).toBe(200);
    const p = await c.next(m => m.t === 'profile');
    expect(p).toMatchObject({ gained: 0, coins: 0, profile: { coins: 0, owned: { chars: ['thierry'] } } });
    expect(p.profile.unlocked).toContain('thierry');
    c.close();
  });
});

describe('friends’ stats', () => {
  it('lists accepted friends only, with level, stats and collection, never coins', async () => {
    const a = await account(), b = await account({ coins: 999, xp: 120 }), c = await account(), d = await account();
    await store.requestFriend(a.id, b.id); await store.acceptFriend(b.id, a.id);
    await store.requestFriend(a.id, c.id);                   // pending, asked by a
    await store.requestFriend(d.id, a.id);                   // pending, asked of a
    await store.grant(b.id, { kind: 'trails', item: 'laser' });
    await store.setStats(b.id, { races: 4, wins: 'junk' });
    const r = await get('/api/stats/friends', a.token);
    expect(r.status).toBe(200);
    const { friends } = await r.json();
    expect(friends).toHaveLength(1);
    expect(friends[0]).toMatchObject({ id: b.id, name: b.name, level: 2, stats: { races: 4, wins: 0 }, collection: { have: 1 } });
    expect(Object.keys(friends[0]).sort()).toEqual(['collection', 'id', 'level', 'name', 'stats']);
    expect((await (await get('/api/stats/friends', c.token)).json()).friends).toEqual([]);
  });
});

describe('the admin’s coin grant', () => {
  it('is the admin’s only', async () => {
    const u = await account();
    for (const token of [undefined, u.token]) expect((await post('/api/admin/coins', { id: u.id, amount: 10 }, token)).status).toBe(401);
    expect((await store.user(u.id)).coins).toBe(0);
  });

  it('takes a whole number up to 100 000 either way, for an account that exists', async () => {
    const token = await adminToken(); const u = await account();
    for (const amount of [100_001, -100_001, 'x', 1.5, null, '10']) expect((await post('/api/admin/coins', { id: u.id, amount }, token)).status, String(amount)).toBe(400);
    expect((await post('/api/admin/coins', { amount: 5 }, token)).status).toBe(400);
    expect((await post('/api/admin/coins', { id: 'nobody', amount: 5 }, token)).status).toBe(404);
    expect((await post('/api/admin/coins', { id: u.id, amount: 0 }, token)).status).toBe(200);
  });

  it('credits the account and shows the balance on its socket at once', async () => {
    const token = await adminToken(); const u = await account();
    const c = client(srv.port); await c.open;
    c.send({ t: 'hello', protocol: 5, token: u.token }); await c.next(m => m.t === 'welcome');
    const r = await post('/api/admin/coins', { id: u.id, amount: 1000 }, token);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ user: { id: u.id, name: u.name, coins: 1000 } });
    expect((await c.next(m => m.t === 'profile')).profile.coins).toBe(1000);
    const listed = (await (await get('/api/admin/users?q=' + u.name.toLowerCase(), token)).json()).users[0];
    expect(listed.coins).toBe(1000);
    c.close();
  });
});

describe('settleRace', () => {
  const DAY = Date.UTC(2026, 9, 27, 12);
  /** A fresh account in its own store, its daily bonus already paid on DAY unless `daily`. */
  async function fresh({ daily = false, xp = 0 } = {}) {
    const s = openFileStore(null);
    let u = await s.createUser({ name: 'R' + (++seq), hash: 'x' });
    if (xp) u = await s.addXp(u.id, xp);
    if (!daily) u = await s.setStats(u.id, { lastDaily: utcDay(DAY) });
    return { s, u };
  }

  it('pays solo races up to the day\'s allowance in politicoins, never less experience, and a team race in full', async () => {
    const { s, u } = await fresh();
    const win = { rank: 0, field: 6, finished: true, pickups: 60, goals: 3, solo: true };
    await s.setStats(u.id, { lastDaily: utcDay(DAY), soloDay: utcDay(DAY), soloCoins: SOLO_DAILY_COINS - 100 });   // a day's racing already paid
    const last = await settleRace(s, u, win, { now: DAY });
    expect(last.gain).toMatchObject({ coins: 100 + last.gain.levelUpCoins, capped: true });   // paid up to the allowance, not refused
    expect(last.gain.xp).toBe(70 + 3 * 15);                                                    // the experience is whole
    expect(last.after.stats).toMatchObject({ soloDay: utcDay(DAY), soloCoins: SOLO_DAILY_COINS });
    const over = await settleRace(s, u, win, { now: DAY });
    expect(over.gain).toMatchObject({ coins: over.gain.levelUpCoins, capped: true, xp: 70 + 3 * 15 });
    const team = await settleRace(s, u, { rank: 0, field: 6, finished: true, teamWon: true }, { now: DAY });
    expect(team.gain).toMatchObject({ capped: false });
    expect(team.gain.coins - team.gain.levelUpCoins).toBeGreaterThanOrEqual(60 + 20);          // the server ran that race: paid in full
    const next = await settleRace(s, u, { ...win, pickups: 0, goals: 0 }, { now: DAY + 86_400_000 });
    expect(next.gain).toMatchObject({ capped: false, daily: true });                           // a new day, a new allowance, and its bonus on top
    expect(next.after.stats.soloCoins).toBeLessThan(200);
  });

  it('multiplies the race’s experience and politicoins by the admin’s settings, not the fixed bonuses', async () => {
    const race = { rank: 0, field: 6, finished: true, pickups: 10, goals: 1 };
    const plain = (await (async () => { const { s, u } = await fresh(); return settleRace(s, u, race, { now: DAY }); })()).gain;
    expect(plain).toMatchObject({ xp: 70 + GOAL_XP, xpMult: 1, coinMult: 1 });
    const base = plain.coins - plain.levelUpCoins;                        // what the race itself paid
    const { s, u } = await fresh({ daily: true });
    const { gain, after } = await settleRace(s, u, race, { now: DAY, game: { xpMult: 2, coinMult: 1.5 } });
    expect(gain).toMatchObject({ xp: (70 + GOAL_XP) * 2, xpMult: 2, coinMult: 1.5, daily: true, capped: false });
    expect(gain.coins).toBe(Math.round(base * 1.5) + DAILY_COINS + gain.levelUpCoins);   // the day's bonus and a level's are not multiplied
    expect(after.xp).toBe(gain.xp);
    expect(after.coins).toBe(gain.coins);
    // halved, rounded to the nearest unit
    const half = await (async () => { const f = await fresh(); return settleRace(f.s, f.u, { rank: 5, field: 6, finished: true }, { now: DAY, game: { xpMult: 0.5, coinMult: 0.5 } }); })();
    expect(half.gain).toMatchObject({ xp: 10, coins: 6 });                // 20 xp and 12 coins for a last place
  });

  it('multiplies what the place pays by the solo level, not the run’s own lines, and never in a team race', async () => {
    const race = { rank: 1, field: 6, finished: true, pickups: 10, goals: 1, solo: true };
    const pay = async extra => { const { s, u } = await fresh(); return (await settleRace(s, u, { ...race, ...extra }, { now: DAY })).gain; };
    const normal = await pay({ difficulty: 'normal' }), easy = await pay({ difficulty: 'easy' }), hard = await pay({ difficulty: 'hard' });
    // second of six: 60 xp and 45 politicoins for the place; the goal's 15 xp and 25 coins and the 10 picked up are not multiplied
    expect(normal).toMatchObject({ xp: 60 + GOAL_XP, level: 1 });
    expect(easy).toMatchObject({ xp: 48 + GOAL_XP, level: 0.8 });
    expect(hard).toMatchObject({ xp: 78 + GOAL_XP, level: 1.3 });
    const raceCoins = g => g.coins - g.levelUpCoins;
    expect(raceCoins(normal)).toBe(45 + 10 + 25);
    expect(raceCoins(easy)).toBe(36 + 10 + 25);
    expect(raceCoins(hard)).toBe(Math.round(45 * 1.3) + 10 + 25);
    // no level, or one that does not exist: normal
    for (const difficulty of [undefined, 'insane', 3, '__proto__']) expect(await pay({ difficulty })).toMatchObject({ xp: normal.xp, level: 1 });
    // a team race has no level, whatever it claims
    const team = await pay({ solo: false, difficulty: 'hard' });
    expect(team).toMatchObject({ xp: normal.xp, level: 1 });
  });

  it('counts a multiplier out of range, or not a number, as 1', async () => {
    for (const game of [undefined, null, {}, { xpMult: 0, coinMult: -3 }, { xpMult: 50, coinMult: 5.01 }, { xpMult: '2', coinMult: NaN }, { xpMult: Infinity, coinMult: true }]) {
      const { s, u } = await fresh();
      const { gain } = await settleRace(s, u, { rank: 5, field: 6, finished: true }, { now: DAY, game });
      expect(gain, JSON.stringify(game)).toMatchObject({ xp: 20, coins: 12, xpMult: 1, coinMult: 1 });
    }
  });

  it('holds a multiplied solo race to the day’s allowance all the same', async () => {
    const { s, u } = await fresh();
    const win = { rank: 0, field: 6, finished: true, pickups: 60, goals: 3, solo: true };
    await s.setStats(u.id, { lastDaily: utcDay(DAY), soloDay: utcDay(DAY), soloCoins: SOLO_DAILY_COINS - 100 });
    const last = await settleRace(s, u, win, { now: DAY, game: { coinMult: 5, xpMult: 5 } });
    expect(last.gain).toMatchObject({ coins: 100 + last.gain.levelUpCoins, capped: true, xp: (70 + 3 * GOAL_XP) * 5 });
    expect(last.after.stats.soloCoins).toBe(SOLO_DAILY_COINS);
    const over = await settleRace(s, u, win, { now: DAY, game: { coinMult: 5 } });
    expect(over.gain.coins).toBe(over.gain.levelUpCoins);                 // nothing left today, whatever the multiplier
    expect(over.after.stats.soloCoins).toBe(SOLO_DAILY_COINS);
    // a fresh day at x5: a single race can reach the allowance but never pass it
    const next = await settleRace(s, u, win, { now: DAY + 86_400_000, game: { coinMult: 5 } });
    expect(next.after.stats.soloCoins).toBeLessThanOrEqual(SOLO_DAILY_COINS);
    expect(next.gain.coins - next.gain.levelUpCoins - DAILY_COINS).toBeLessThanOrEqual(SOLO_DAILY_COINS);
  });

  it('pays politicoins by place, a DNF and a team win', async () => {
    for (let rank = 0; rank < 8; rank++) {
      const { s, u } = await fresh();
      const { after, gain } = await settleRace(s, u, { rank, field: 8, finished: true }, { now: DAY });
      expect(gain.coins, 'rank ' + rank).toBe(RACE_COINS[Math.min(rank, RACE_COINS.length - 1)]);
      expect(after.coins).toBe(gain.coins);
      expect(gain).toMatchObject({ daily: false, levelUp: false, levelUpCoins: 0 });
    }
    let { s, u } = await fresh();
    expect((await settleRace(s, u, { rank: 0, field: 6, finished: false }, { now: DAY })).gain).toMatchObject({ xp: 10, coins: 5 });
    ({ s, u } = await fresh());
    expect((await settleRace(s, u, { rank: 1, field: 6, finished: true, teamWon: true }, { now: DAY })).gain).toMatchObject({ xp: 80, coins: 45 + 20 });
  });

  it('pays the level-up bonus for every level reached', async () => {
    const { s, u } = await fresh({ xp: 100 });
    const { after, gain } = await settleRace(s, u, { rank: 0, field: 6, finished: true }, { now: DAY });
    expect(gain).toMatchObject({ xp: 70, levelUp: true, levelUpCoins: LEVEL_UP_COINS, coins: 60 + LEVEL_UP_COINS });
    expect(after.xp).toBe(170);
    expect(levelUpBonus(1, 4)).toBe(3 * LEVEL_UP_COINS);   // the same at every level (D11)
    expect(levelUpBonus(3, 3)).toBe(0);
    // a stale record of the account does not pay a level twice: the level before is read from the stored total
    const again = await settleRace(s, u, { rank: 5, field: 6, finished: true }, { now: DAY });
    expect(again.gain).toMatchObject({ levelUp: false, levelUpCoins: 0 });
  });

  it('pays the daily bonus on the first race of each UTC day only', async () => {
    const { s, u } = await fresh({ daily: true });
    const late = Date.UTC(2026, 9, 27, 23, 0), later = Date.UTC(2026, 9, 27, 23, 59), next = Date.UTC(2026, 9, 28, 0, 1);
    const first = await settleRace(s, u, { rank: 5, field: 6, finished: true }, { now: late });
    expect(first.gain).toMatchObject({ daily: true, coins: 12 + DAILY_COINS });
    expect((await settleRace(s, u, { rank: 5, field: 6, finished: true }, { now: later })).gain).toMatchObject({ daily: false, coins: 12 });
    const third = await settleRace(s, u, { rank: 5, field: 6, finished: true }, { now: next });
    expect(third.gain).toMatchObject({ daily: true, coins: 12 + DAILY_COINS });
    expect(third.after.stats).toMatchObject({ lastDaily: '2026-10-28', lastRaceAt: next });
  });

  it('keeps the best lap and race time per circuit, and counts everything', async () => {
    const { s, u } = await fresh();
    const race = o => settleRace(s, u, { field: 6, finished: true, trackId: 'elysee', charId: 'victor', solo: true, ...o }, { now: DAY });
    await race({ rank: 0, bestLap: 42.5, time: 140 });
    await race({ rank: 2, bestLap: 40, time: 150 });
    await race({ rank: 4, bestLap: 50, time: 120, solo: false, teamWon: true });
    await race({ rank: 1, bestLap: 3, time: 4000 });                                         // out of range: ignored
    await race({ rank: 0, bestLap: 39, time: 100, finished: false, charId: 'nobody' });       // DNF: no race time, no win
    const { after } = await race({ rank: 3, bestLap: 30, trackId: 'nowhere' });               // unknown circuit: no time kept
    expect(after.stats).toEqual({
      races: 6, wins: 1, podiums: 3, finished: 5, dnf: 1, solo: 5, team: 1, teamWins: 1, boxes: 0,
      coinsEarned: 60 + (35 + levelUpCoins(2) + streakCoins(35, 2)) + (18 + 20) + 45 + 5 + (25 + levelUpCoins(3)), coinsSpent: 0,   // 120 xp at the second race, 280 at the last; the second is the second podium in a row
      podiumStreak: 0, bestStreak: 2, goals: 0, pickups: 0, pity: 0,
      drops: { char: 0, part: 0, trail: 0, coins: 0 }, recent: [],
      bestLap: { elysee: 39 }, bestTime: { elysee: 120 }, byChar: { victor: 5 },
      lastDaily: utcDay(DAY), lastRaceAt: DAY,
      soloDay: utcDay(DAY), soloCoins: 60 + 35 + streakCoins(35, 2) + 45 + 5 + 25,   // what the five solo races paid, bonuses apart
      soloXp: expect.any(Number),
    });
    expect(normaliseStats(after.stats)).toEqual(after.stats);
  });

  it('answers null for an account that is gone', async () => {
    const s = openFileStore(null);
    expect(await settleRace(s, { id: 'gone', xp: 0 }, { rank: 0, field: 6, finished: true })).toBeNull();
  });

  it('pays the run: the coins picked (capped), the goals in experience and coins (capped at three)', async () => {
    let { s, u } = await fresh();
    let { gain } = await settleRace(s, u, { rank: 5, field: 6, finished: true, pickups: 12, goals: 2 }, { now: DAY });
    expect(gain).toMatchObject({ xp: 20 + 2 * GOAL_XP, coins: RACE_COINS[5] + 12 + 2 * GOAL_COINS, pickups: 12, goals: 2, goalXp: 2 * GOAL_XP, goalCoins: 2 * GOAL_COINS, streak: 0, streakCoins: 0 });
    ({ s, u } = await fresh());
    ({ gain } = await settleRace(s, u, { rank: 5, field: 6, finished: true, pickups: 9999, goals: 99 }, { now: DAY }));
    expect(gain.pickups).toBe(PICKUP_CAP); expect(gain.goals).toBe(3);
    ({ s, u } = await fresh());
    ({ gain } = await settleRace(s, u, { rank: 5, field: 6, finished: true, pickups: -4, goals: 'x' }, { now: DAY }));
    expect(gain).toMatchObject({ pickups: 0, goals: 0 });
  });

  it('counts a podium streak, pays it from the second podium in a row and resets it off the podium', async () => {
    const { s, u } = await fresh();
    const run = async rank => (await settleRace(s, await s.user(u.id), { rank, field: 6, finished: true }, { now: DAY })).gain;
    expect(await run(0)).toMatchObject({ streak: 1, streakCoins: 0 });
    expect(await run(1)).toMatchObject({ streak: 2, streakCoins: streakCoins(RACE_COINS[1], 2) });
    expect(streakCoins(RACE_COINS[1], 2)).toBeGreaterThan(0);
    expect(await run(2)).toMatchObject({ streak: 3 });
    expect(await run(4)).toMatchObject({ streak: 0, streakCoins: 0 });
    const stats = normaliseStats((await s.user(u.id)).stats);
    expect(stats.podiumStreak).toBe(0); expect(stats.bestStreak).toBe(3);
    expect(streakCoins(100, 99)).toBe(Math.round(100 * 0.2 * 5));   // capped at STREAK_MAX steps
  });
});

describe('ownedOf', () => {
  it('seeds a pre-economy account once with what its level had unlocked', async () => {
    const s = openFileStore(null); const log = { info: vi.fn() };
    const created = await s.createUser({ name: 'Ancien', hash: 'x' });
    const u = await s.addXp(created.id, 120 + 160 + 200);                                       // level 4
    expect(u.owned).toBeNull();
    const setOwned = vi.spyOn(s, 'setOwned');
    expect(await ownedOf(s, u, { log })).toEqual({ chars: ['lucie', 'patrick', 'bernadette'], parts: [], trails: [] });
    expect(setOwned).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(await ownedOf(s, u, { log })).toEqual({ chars: ['lucie', 'patrick', 'bernadette'], parts: [], trails: [] });   // the same stale record
    expect(setOwned).toHaveBeenCalledTimes(1);
    expect((await s.user(u.id)).owned).toEqual({ chars: ['lucie', 'patrick', 'bernadette'], parts: [], trails: [] });
  });

  it('seeds a new account with nothing, quietly, and cleans a stored inventory', async () => {
    const s = openFileStore(null); const log = { info: vi.fn() };
    const u = await s.createUser({ name: 'Neuf', hash: 'x' });
    expect(await ownedOf(s, u, { log })).toEqual({ chars: [], parts: [], trails: [] });
    expect((await s.user(u.id)).owned).toEqual({ chars: [], parts: [], trails: [] });
    expect(log.info).not.toHaveBeenCalled();
    const junk = await s.setOwned(u.id, { chars: ['victor', 'thierry', 'nobody'], parts: ['wheels:classic', 'wheels:gold'], trails: ['none'] });
    expect(await ownedOf(s, junk, { log })).toEqual({ chars: ['thierry'], parts: ['wheels:gold'], trails: [] });
  });

  it('gives the admin the whole catalogue without storing it', async () => {
    const s = openFileStore(null);
    const u = await s.createUser({ name: 'Admin', hash: 'x' });
    const setOwned = vi.spyOn(s, 'setOwned');
    expect(await ownedOf(s, u, { admin: true })).toBe(EVERYTHING);
    expect(setOwned).not.toHaveBeenCalled();
  });
});

describe('normaliseStats', () => {
  it('repairs every field and drops what it does not know', () => {
    expect(normaliseStats(null)).toEqual({
      races: 0, wins: 0, podiums: 0, finished: 0, dnf: 0, solo: 0, team: 0, teamWins: 0, boxes: 0, coinsEarned: 0, coinsSpent: 0,
      podiumStreak: 0, bestStreak: 0, goals: 0, pickups: 0, pity: 0,
      drops: { char: 0, part: 0, trail: 0, coins: 0 }, recent: [], bestLap: {}, bestTime: {}, byChar: {}, lastDaily: null, lastRaceAt: null, soloDay: null, soloCoins: 0, soloXp: 0,
    });
    const ring = normaliseStats({ recent: [
      { kind: 'coins', amount: 50, at: 5 }, { kind: 'hat', id: 'x', at: 5 }, 'junk', { kind: 'char', id: 'lucie', grade: 'bogus', amount: -1, at: 'now' },
      ...Array.from({ length: 12 }, (_, i) => ({ kind: 'part', id: 'wheels:gold', grade: 'mythic', at: i + 1 })),
    ] }).recent;
    expect(ring).toHaveLength(10);
    expect(ring.slice(0, 2)).toEqual([{ kind: 'coins', amount: 50, at: 5 }, { kind: 'char', id: 'lucie', at: 0 }]);
    expect(ring[2]).toEqual({ kind: 'part', id: 'wheels:gold', grade: 'mythic', at: 1 });
    const s = normaliseStats({
      races: 3, wins: -1, podiums: 1.5, dnf: '2', junk: 1,
      drops: { char: 2, part: -1, hat: 4 }, bestLap: { elysee: 41, bourbon: 2, nowhere: 30 }, bestTime: 'fast',
      byChar: JSON.parse('{"victor": 2, "nobody": 3, "gege": 0, "__proto__": {"x": 1}}'), lastDaily: 'yesterday', lastRaceAt: -4,
    });
    expect(s).toMatchObject({ races: 3, wins: 0, podiums: 0, dnf: 0, drops: { char: 2, part: 0, trail: 0, coins: 0 }, bestLap: { elysee: 41 }, bestTime: {}, byChar: { victor: 2 }, lastDaily: null, lastRaceAt: null });
    expect(s).not.toHaveProperty('junk');
    expect(normaliseStats([1, 2])).toEqual(normaliseStats({}));
  });
});

describe('the solo experience of a day', () => {
  it('stops at the allowance, so levels cannot be climbed by repeated reports', async () => {
    const { SOLO_DAILY_XP } = await import('../../game/src/engine/catalog.js');
    const store = openFileStore(null);
    const user = await store.createUser({ name: 'Farmer', hash: 'h' });
    const now = Date.UTC(2026, 0, 5, 12);
    let total = 0;
    for (let i = 0; i < 80; i++) total += (await settleRace(store, user, { solo: true, finished: true, rank: 0, total: 6, goals: 3 }, { now: now + i * 1000 })).gain.xp;
    expect(total).toBe(SOLO_DAILY_XP);
    expect((await store.user(user.id)).xp).toBe(SOLO_DAILY_XP);
    // the next day opens a new allowance, and a team race is never held back
    expect((await settleRace(store, user, { solo: true, finished: true, rank: 0, total: 6 }, { now: now + 86_400_000 })).gain.xp).toBeGreaterThan(0);
    const again = await store.createUser({ name: 'Team', hash: 'h' });
    for (let i = 0; i < 80; i++) await settleRace(store, again, { solo: false, finished: true, rank: 0, total: 6 }, { now: now + i * 1000 });
    expect((await store.user(again.id)).xp).toBeGreaterThan(SOLO_DAILY_XP);
  });
});
