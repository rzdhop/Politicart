import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { brotliCompressSync, gzipSync } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { DAILY_COINS, DNF_COINS, SOLO_DAILY_COINS } from '../../game/src/engine/catalog.js';
import { xpForRace } from '../../game/src/engine/progress.js';
import { accountApi } from './accounts.js';
import { startServer } from './server.js';
import { openFileStore } from './store.js';

// A client that records every message and can wait for one matching a test.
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
const isRoom = pred => m => m.t === 'room' && pred(m.room);

let srv, dir;
/** A chunk big enough to compress (the real ones are hundreds of kB). */
const CHUNK = 'export const chunk = ' + JSON.stringify('politikart '.repeat(400)) + ';\n';
const races = [];
const fakeRace = (room, roster, io) => {
  const r = { room: room.code, roster, inputs: [], left: [], io, stopped: false };
  races.push(r);
  return { input: (id, m) => r.inputs.push([id, m]), leave: id => r.left.push(id), stop: () => { r.stopped = true; } };
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kr-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>kr</title>');
  writeFileSync(join(dir, 'app.js'), 'console.log(1)');
  for (const f of ['favicon.ico', 'favicon.svg', 'favicon-32.png', 'apple-touch-icon.png']) writeFileSync(join(dir, f), 'icon');
  // a hashed chunk with the siblings the build's compress script writes, and one without
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'chunk-abc123.js'), CHUNK);
  writeFileSync(join(dir, 'assets', 'chunk-abc123.js.br'), brotliCompressSync(Buffer.from(CHUNK)));
  writeFileSync(join(dir, 'assets', 'chunk-abc123.js.gz'), gzipSync(Buffer.from(CHUNK)));
  writeFileSync(join(dir, 'assets', 'plain-def456.js'), 'export const plain = 1;');
  srv = await startServer({ port: 0, host: '127.0.0.1', staticDir: dir, runRace: fakeRace, loginTries: 1000, now: () => Date.now() + skew });
});
afterAll(() => srv.close());

const url = p => `http://127.0.0.1:${srv.port}${p}`;
const post = (p, body, token) => fetch(url(p), { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
/** Milliseconds added to the main server's clock: a solo race's ticket is taken, then the race's time passes (solo). */
let skew = 0;
/**
 * Play a solo race on the main server: its ticket at the start (D13), `after`
 * seconds on the server's clock, then the result with the ticket. Resolves
 * the result's response.
 */
async function solo(token, body, { after = (typeof body.time === 'number' ? body.time : 140) + 5, ticket } = {}) {
  const t = await (await post('/api/race/start', { trackId: body.trackId ?? null, difficulty: body.difficulty }, token)).json();
  skew = after * 1000;
  try { return await post('/api/progress', { ...body, ticket: ticket === undefined ? t.ticket : ticket }, token); } finally { skew = 0; }
}
let seq = 0;
/** A fresh account: its name and session token. */
async function account(prefix = 'User') {
  const name = prefix + (++seq);
  const r = await post('/api/register', { name, password: 'secret1' });
  const j = await r.json(); return { name, token: j.token, profile: j.profile };
}
/** An open socket that said hello, as an account (token) or a guest (name). */
async function hello(who) {
  const c = client(srv.port); await c.open;
  c.send({ t: 'hello', protocol: 4, ...(typeof who === 'string' ? { name: who } : { token: who.token }) });
  c.welcome = await c.next(m => m.t === 'welcome');
  return c;
}

describe('http', () => {
  it('answers the probe the client uses to show the Multijoueur button', async () => {
    const r = await fetch(url('/api/kr'));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ kr: 'server', protocol: 4 });
  });

  it('lets a page on another origin read the probe', async () => {
    const r = await fetch(url('/api/kr'), { headers: { origin: 'https://rzdhop.github.io' } });
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('serves the built game with content types', async () => {
    const page = await fetch(url('/'));
    expect(page.headers.get('content-type')).toMatch(/text\/html/);
    expect(await page.text()).toContain('<title>kr</title>');
    expect((await fetch(url('/app.js'))).headers.get('content-type')).toMatch(/javascript/);
    expect((await fetch(url('/nope.js'))).status).toBe(404);
  });

  it('sends the page and its files with a policy that runs no script but its own and lets nobody frame it', async () => {
    for (const path of ['/', '/app.js']) {
      const r = await fetch(url(path));
      expect(r.headers.get('content-security-policy')).toMatch(/script-src 'self';/);
      expect(r.headers.get('content-security-policy')).toMatch(/frame-ancestors 'none'/);
      expect(r.headers.get('content-security-policy')).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline/);
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(r.headers.get('x-frame-options')).toBe('DENY');
      expect(r.headers.get('strict-transport-security')).toBeNull();        // plain HTTP: no promise of HTTPS
    }
    expect((await fetch(url('/'), { headers: { 'x-forwarded-proto': 'https' } })).headers.get('strict-transport-security')).toMatch(/max-age=\d+/);
  });

  it('gives one address its share of the sockets, tells them of a restart, and never serves a source map', async () => {
    const closed = ws => new Promise(ok => ws.on('close', code => ok(code)));
    const open = port => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); return new Promise(ok => ws.on('open', () => ok(ws))); };
    const two = await startServer({ port: 0, host: '127.0.0.1', staticDir: dir, runRace: fakeRace, loginTries: 1000, maxConnsPerAddr: 2 });
    const a = await open(two.port), b = await open(two.port), c = await open(two.port);
    expect(await closed(c)).toBe(1013);                                     // the third from one address is turned away
    const leaving = closed(a);
    a.close(); await leaving;
    const d = await open(two.port);                                         // a place freed is a place given back
    const restart = Promise.all([closed(b), closed(d)]);
    expect((await fetch(`http://127.0.0.1:${two.port}/assets/anything.js.map`)).status).toBe(404);
    await two.close();
    expect(await restart).toEqual([1012, 1012]);                            // « service restart », which a client may answer by reconnecting
  });

  it('closes a socket that talks faster than any player, and takes no more sockets or races than it was given', async () => {
    const closed = ws => new Promise(ok => ws.on('close', code => ok(code)));
    const flood = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`); await new Promise(ok => flood.on('open', ok));
    const gone = closed(flood);
    for (let i = 0; i < 150; i++) flood.send(JSON.stringify({ t: 'friends' }));
    expect(await gone).toBe(1008);

    const small = await startServer({ port: 0, host: '127.0.0.1', staticDir: dir, runRace: fakeRace, loginTries: 1000, maxConns: 1, maxRaces: 0 });
    try {
      const open = port => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); return new Promise(ok => ws.on('open', () => ok(ws))); };
      const first = await open(small.port), second = await open(small.port);
      expect(await closed(second)).toBe(1013);                              // full: the second socket is turned away
      const said = t => new Promise(ok => first.on('message', raw => { const m = JSON.parse(String(raw)); if (m.t === t) ok(m); }));
      const reg = await (await fetch(`http://127.0.0.1:${small.port}/api/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Plein', password: 'secret1' }) })).json();
      const room = said('room'); first.send(JSON.stringify({ t: 'hello', protocol: 4, token: reg.token })); first.send(JSON.stringify({ t: 'create' })); await room;
      const error = said('error'); first.send(JSON.stringify({ t: 'set', ready: true })); first.send(JSON.stringify({ t: 'start' }));
      expect((await error).msg).toMatch(/serveur est plein/);
      first.close();
    } finally { small.close(); }
  });

  it('keeps an account in one room at a time: a second tab takes the first one out', async () => {
    const u = await account();
    const a = await hello(u), b = await hello(u);
    a.send({ t: 'create' }); const ra = await a.next(m => m.t === 'room' && m.room);
    b.send({ t: 'create' }); const rb = await b.next(m => m.t === 'room' && m.room);
    expect(rb.room.code).not.toBe(ra.room.code);
    expect((await a.next(m => m.t === 'room' && !m.room)).room).toBeNull();
    expect((await a.next(m => m.t === 'error')).msg).toMatch(/autre onglet/);
    a.close?.(); b.close?.();
  });

  it('serves the icons the game links, the bare /favicon.ico a browser asks for included', async () => {
    for (const [f, type] of [['favicon.ico', 'image/x-icon'], ['favicon.svg', 'image/svg+xml'], ['favicon-32.png', 'image/png'], ['apple-touch-icon.png', 'image/png']]) {
      const r = await fetch(url('/' + f));
      expect(r.status, f).toBe(200);
      expect(r.headers.get('content-type'), f).toBe(type);
    }
  });

  it('never serves a file outside the game build', async () => {
    const r = await fetch(url('/%2e%2e/%2e%2e/package.json'));
    expect([403, 404]).toContain(r.status);
  });

  // DEC-055: hashed assets are immutable, the rest revalidate with an ETag.
  it('caches the hashed assets for a year and the page not at all', async () => {
    const chunk = await fetch(url('/assets/chunk-abc123.js'), { headers: { 'accept-encoding': 'identity' } });
    expect(chunk.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    for (const p of ['/', '/index.html', '/app.js', '/favicon.svg']) {
      const r = await fetch(url(p), { headers: { 'accept-encoding': 'identity' } });
      expect(r.headers.get('cache-control'), p).toBe('no-cache');
      expect(r.headers.get('etag'), p).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    }
  });

  it('answers 304 to a page the browser already has, and 200 once it changed', async () => {
    const first = await fetch(url('/'), { headers: { 'accept-encoding': 'identity' } });
    const etag = first.headers.get('etag');
    const again = await fetch(url('/'), { headers: { 'accept-encoding': 'identity', 'if-none-match': etag } });
    expect(again.status).toBe(304);
    expect(again.headers.get('etag')).toBe(etag);
    expect(await again.text()).toBe('');
    const stale = await fetch(url('/'), { headers: { 'accept-encoding': 'identity', 'if-none-match': 'W/"0-0"' } });
    expect(stale.status).toBe(200);
    // a HEAD carries the same headers and no body
    const head = await fetch(url('/'), { method: 'HEAD', headers: { 'accept-encoding': 'identity' } });
    expect(head.headers.get('etag')).toBe(etag);
    expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength('<!doctype html><title>kr</title>')));
  });

  it('serves a text asset from its brotli sibling, else gzip, else as is, with Vary', async () => {
    const raw = Buffer.byteLength(CHUNK);
    const br = await fetch(url('/assets/chunk-abc123.js'), { headers: { 'accept-encoding': 'gzip, deflate, br' } });
    expect(br.headers.get('content-encoding')).toBe('br');
    expect(br.headers.get('vary')).toBe('Accept-Encoding');
    expect(br.headers.get('content-type')).toMatch(/javascript/);
    expect(Number(br.headers.get('content-length'))).toBeLessThan(raw);
    expect(await br.text()).toBe(CHUNK);                                       // fetch inflates it
    const gz = await fetch(url('/assets/chunk-abc123.js'), { headers: { 'accept-encoding': 'gzip;q=1, br;q=0' } });
    expect(gz.headers.get('content-encoding')).toBe('gzip');
    expect(await gz.text()).toBe(CHUNK);
    const plain = await fetch(url('/assets/chunk-abc123.js'), { headers: { 'accept-encoding': 'identity' } });
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(plain.headers.get('content-length')).toBe(String(raw));
    expect(await plain.text()).toBe(CHUNK);
    // each encoding has its own ETag, so a cache never hands a brotli body to a client that cannot read it
    expect(br.headers.get('etag')).not.toBe(plain.headers.get('etag'));
    expect(br.headers.get('etag')).toContain('-br');
    // no sibling, or a binary file: as is
    const none = await fetch(url('/assets/plain-def456.js'), { headers: { 'accept-encoding': 'br, gzip' } });
    expect(none.headers.get('content-encoding')).toBeNull();
    expect(await none.text()).toBe('export const plain = 1;');
    const icon = await fetch(url('/favicon-32.png'), { headers: { 'accept-encoding': 'br, gzip' } });
    expect(icon.headers.get('vary')).toBeNull();
    expect(icon.headers.get('content-encoding')).toBeNull();
  });
});

describe('lobby over WebSocket', () => {
  it('creates a room, lets a guest join by code, and keeps both in sync', async () => {
    const alice = await account('Alice');
    const a = await hello(alice), b = await hello('Bob');
    const wa = a.welcome, wb = b.welcome;
    expect(wa.profile.name).toBe(alice.name);
    expect(wa.profile).toMatchObject({ coins: 0, owned: { chars: [], parts: [], trails: [] }, reachable: ['victor', 'gege', 'maurice', 'capucine'] });
    expect(wb.profile).toBeNull();
    a.send({ t: 'create' });
    const { room } = await a.next(isRoom(r => r.players.length === 1));
    expect(room.host).toBe(wa.id);
    expect(room.code).toMatch(/^[A-Z]{4}$/);
    // a guest owns the commons only: the gold wheels it sends are dropped, its colours kept (DEC-035)
    b.send({ t: 'join', code: room.code.toLowerCase(), style: { wheels: 'gold', trail: 'laser', body: '#112233' } });
    const both = await a.next(isRoom(r => r.players.length === 2));
    expect(both.room.players[1].style).toEqual({ body: '#112233' });
    expect(both.room.players.map(p => p.name)).toEqual([alice.name, 'Bob']);
    expect(both.room.players.map(p => p.guest)).toEqual([false, true]);
    expect(both.room.players.map(p => p.team)).toEqual(['bleu', 'rouge']);

    b.send({ t: 'set', team: 'bleu', ready: true });
    await a.next(isRoom(r => r.players[1].team === 'bleu' && r.players[1].ready));

    b.send({ t: 'start' });
    expect((await b.next(m => m.t === 'error')).msg).toMatch(/hôte/);

    a.send({ t: 'track', trackIdx: 2 });
    a.send({ t: 'start' });
    await a.next(isRoom(r => r.phase === 'race' && r.trackIdx === 2));
    const race = races.at(-1);
    expect(race.room).toBe(room.code);
    expect(race.roster).toHaveLength(6);
    expect(race.roster.filter(s => !s.isAI).map(s => s.playerId)).toEqual([wa.id, wb.id]);

    b.send({ t: 'input', seq: 1, c: { throttle: true } });
    await new Promise(r => setTimeout(r, 100));
    expect(race.inputs).toEqual([[wb.id, { t: 'input', seq: 1, c: { throttle: true } }]]);

    // The race reports back: everyone gets the results and the room returns to the lobby.
    race.io.done({ ranking: [], teams: [] });
    await b.next(m => m.t === 'results');
    await b.next(isRoom(r => r.phase === 'lobby' && r.players.every(p => !p.ready)));

    a.close(); b.close();
  });

  it('rejects an unknown code and ignores garbage', async () => {
    const c = client(srv.port); await c.open;
    c.send({ t: 'hello', protocol: 4, name: 'Zoé' }); await c.next(m => m.t === 'welcome');
    c.send({ t: 'join', code: 'ZZZZ' });
    expect((await c.next(m => m.t === 'error')).msg).toMatch(/Aucune salle/);
    c.send({ t: '__proto__' }); c.send({ t: 'constructor' });
    c.send({ t: 'hello', protocol: 4, name: 'Zoé' }); await c.next(m => m.t === 'welcome');   // still alive
    c.close();
  });

  it('tells a page built for another protocol to reload, and seats it in no room', async () => {
    const host = await hello(await account('Hote')); host.send({ t: 'create' });
    const { room } = await host.next(m => m.t === 'room' && m.room);
    for (const hello of [{ t: 'hello', name: 'Vieux' }, { t: 'hello', name: 'Vieux', protocol: 3 }]) {   // a page from before the check sends no number
      const c = client(srv.port); await c.open;
      c.send(hello);
      expect((await c.next(m => m.t === 'error')).msg).toMatch(/rechargez la page/);
      await c.next(m => m.t === 'welcome');
      c.send({ t: 'join', code: room.code });
      expect((await c.next(m => m.t === 'error')).msg).toMatch(/rechargez la page/);
      c.close();
    }
    host.close();
  });

  it('hands the race the departure of a player and drops an empty room', async () => {
    const a = await hello(await account()), b = await hello('B'); const wb = b.welcome;
    a.send({ t: 'create' }); const { room } = await a.next(isRoom(() => true));
    b.send({ t: 'join', code: room.code }); await a.next(isRoom(r => r.players.length === 2));
    b.send({ t: 'set', ready: true }); await a.next(isRoom(r => r.players[1]?.ready));
    a.send({ t: 'start' }); await a.next(isRoom(r => r.phase === 'race'));
    const race = races.at(-1);
    b.close();
    await a.next(isRoom(r => r.players.length === 1));
    expect(race.left).toEqual([wb.id]);
    a.close();
    await new Promise(r => setTimeout(r, 100));
    expect(srv.rooms.has(room.code)).toBe(false);
    expect(race.stopped).toBe(true);
  });
});

describe('accounts', () => {
  it('signs up, refuses a taken name or a bad password, logs in and out', async () => {
    const r = await post('/api/register', { name: 'Marianne', password: 'liberte' });
    expect(r.status).toBe(200);
    const { token, profile } = await r.json();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(profile).toMatchObject({ name: 'Marianne', xp: 0, level: 1, unlocked: ['victor', 'gege', 'maurice', 'capucine'] });
    expect((await post('/api/register', { name: 'marianne', password: 'egalite' })).status).toBe(409);
    expect((await post('/api/register', { name: 'Jo', password: 'egalite' })).status).toBe(400);
    expect((await post('/api/register', { name: 'Fraternite', password: '123' })).status).toBe(400);
    expect((await post('/api/login', { name: 'MARIANNE', password: 'nope' })).status).toBe(401);
    const login = await (await post('/api/login', { name: 'MARIANNE', password: 'liberte' })).json();
    expect(login.profile.name).toBe('Marianne');
    const me = await fetch(url('/api/me'), { headers: { authorization: 'Bearer ' + login.token } });
    expect((await me.json()).profile.name).toBe('Marianne');
    await post('/api/logout', {}, login.token);
    expect((await fetch(url('/api/me'), { headers: { authorization: 'Bearer ' + login.token } })).status).toBe(401);
    // the first session still works
    expect((await fetch(url('/api/me'), { headers: { authorization: 'Bearer ' + token } })).status).toBe(200);
  });

  it('answers the browser preflight for another origin', async () => {
    const r = await fetch(url('/api/login'), { method: 'OPTIONS' });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-headers')).toMatch(/authorization/);
  });

  it('takes a guest’s pot at registration, capped at a welcome bonus, and only there (D10)', async () => {
    const reg = async carry => (await post('/api/register', { name: 'Pot' + (++seq), password: 'secret1', ...(carry === undefined ? {} : { carry }) })).json();
    const plain = await reg();
    expect(plain.carried).toEqual({ xp: 0, coins: 0 });
    expect(plain.profile).toMatchObject({ xp: 0, coins: 0, level: 1 });
    const some = await reg({ xp: 120, coins: 85, races: 3 });
    expect(some.carried).toEqual({ xp: 120, coins: 85 });
    expect(some.profile).toMatchObject({ xp: 120, coins: 85, level: 2 });           // experience levels the account; no level bonus on top
    const greedy = await reg({ xp: 1e9, coins: 1e9 });
    expect(greedy.carried).toEqual({ xp: 300, coins: 300 });
    expect(greedy.profile).toMatchObject({ xp: 300, coins: 300 });
    for (const odd of ['all', 7, null, [], { xp: -4, coins: 'many' }, { xp: NaN }]) expect((await reg(odd)).profile).toMatchObject({ xp: 0, coins: 0 });
    // a login carries nothing
    const again = await (await post('/api/login', { name: 'Pot' + seq, password: 'secret1', carry: { xp: 300, coins: 300 } })).json();
    expect(again.profile).toMatchObject({ xp: 0, coins: 0 });
  });

  it('pays a solo race only against the ticket of its start, once, and never sooner than a race lasts', async () => {
    const u = await account();
    const first = await (await solo(u.token, { rank: 0, field: 6, finished: true, time: 140 })).json();
    expect(first.gained).toBe(70);
    expect(first.profile.xp).toBe(70);
    expect(first.unpaid).toBeUndefined();
    // no ticket at all: nothing paid, nothing counted, and the reply says so
    const none = await (await post('/api/progress', { rank: 0, field: 6, finished: true, time: 140 }, u.token)).json();
    expect(none).toMatchObject({ gained: 0, coins: 0, unpaid: true, bonus: { daily: false, levelUp: false, levelUpCoins: 0 } });
    expect(none.profile.stats.races).toBe(1);
    // a ticket is used once: the same one again pays nothing
    const t = (await (await post('/api/race/start', { trackId: 'elysee' }, u.token)).json()).ticket;
    expect(typeof t).toBe('string'); expect(t.length).toBeGreaterThanOrEqual(16);
    skew = 150_000;
    try {
      expect((await (await post('/api/progress', { rank: 0, field: 6, finished: true, time: 140, ticket: t }, u.token)).json()).gained).toBe(70);
      expect(await (await post('/api/progress', { rank: 0, field: 6, finished: true, time: 140, ticket: t }, u.token)).json()).toMatchObject({ gained: 0, unpaid: true });
    } finally { skew = 0; }
    // somebody else's ticket, or a made-up one, is no ticket
    const v = await account();
    const theirs = (await (await post('/api/race/start', {}, v.token)).json()).ticket;
    expect(await (await solo(u.token, { rank: 0, field: 6, finished: true, time: 140 }, { ticket: theirs })).json()).toMatchObject({ gained: 0, unpaid: true });
    expect(await (await solo(u.token, { rank: 0, field: 6, finished: true, time: 140 }, { ticket: { $ne: null } })).json()).toMatchObject({ gained: 0, unpaid: true });
    // a result ten seconds after the start is no race
    expect(await (await solo(u.token, { rank: 0, field: 6, finished: true, time: 140 }, { after: 10 })).json()).toMatchObject({ gained: 0, unpaid: true });
    // a race time the clock since the ticket does not allow is paid as a retirement, like any time no race can have
    const fast = await (await solo(u.token, { rank: 0, field: 6, finished: true, time: 140 }, { after: 100 })).json();
    expect(fast).toMatchObject({ gained: xpForRace({ rank: 0, field: 6, finished: false }) });
    // a ticket left unused for more than half an hour is void
    expect(await (await solo(u.token, { rank: 0, field: 6, finished: true, time: 140 }, { after: 31 * 60 })).json()).toMatchObject({ gained: 0, unpaid: true });
    // a new start replaces the ticket before it
    const old = (await (await post('/api/race/start', {}, u.token)).json()).ticket;
    expect(await (await solo(u.token, { rank: 0, field: 6, finished: true, time: 140 }, { ticket: old })).json()).toMatchObject({ gained: 0, unpaid: true });
    expect((await post('/api/progress', { rank: 0 })).status).toBe(401);
    expect((await post('/api/race/start', {})).status).toBe(401);
  });

  it('pays the circuit and the level the ticket was issued for, whatever the result claims', async () => {
    const u = await account();
    const t = (await (await post('/api/race/start', { trackId: 'bourbon', difficulty: 'easy' }, u.token)).json()).ticket;
    skew = 150_000;
    let r;
    try { r = await (await post('/api/progress', { rank: 1, field: 6, finished: true, time: 140, trackId: 'versailles', difficulty: 'hard', ticket: t }, u.token)).json(); } finally { skew = 0; }
    expect(r).toMatchObject({ gained: 48, bonus: { level: 0.8 } });
    expect(r.profile.stats.bestTime).toEqual({ bourbon: 140 });
  });

  it('pays a solo race in politicoins and keeps its stats: circuit, candidate, times', async () => {
    const u = await account();
    const r = await (await solo(u.token, { rank: 1, field: 6, finished: true, trackId: 'bourbon', charId: 'gege', time: 201.5, bestLap: 55.25 })).json();
    expect(r).toMatchObject({ gained: 60, coins: 45 + 50, bonus: { daily: true, levelUp: false, levelUpCoins: 0 } });
    expect(r.profile.coins).toBe(95);
    expect(r.profile.stats).toMatchObject({ races: 1, podiums: 1, wins: 0, solo: 1, team: 0, bestLap: { bourbon: 55.25 }, bestTime: { bourbon: 201.5 }, byChar: { gege: 1 }, coinsEarned: 95 });
    // anything else in those fields is ignored, never refused
    const v = await account();
    const odd = await (await solo(v.token, { rank: 5, field: 6, finished: true, trackId: 'nowhere', charId: '__proto__', time: 'fast', bestLap: 2 })).json();
    // a finish with no time a lap could take is paid as a retirement: the client's word is held to what a race can be
    expect(odd).toMatchObject({ gained: xpForRace({ rank: 5, field: 6, finished: false }), coins: DNF_COINS + 50 });
    expect(odd.profile.stats).toMatchObject({ races: 1, finished: 0, dnf: 1, bestLap: {}, bestTime: {}, byChar: {} });
    const w = await account();
    const quick = await (await solo(w.token, { rank: 0, field: 6, finished: true, time: 30, pickups: 60, goals: 3 }, { after: 140 })).json();
    expect(quick.profile.stats).toMatchObject({ finished: 0, wins: 0, dnf: 1, bestTime: {} });   // a lap in thirty seconds was not driven
  });

  it('changes a password against the current one, closes the other sessions and hands back a new one', async () => {
    const u = await account('Passe'), other = (await (await post('/api/login', { name: u.name, password: 'secret1' })).json()).token;
    expect((await post('/api/password', { current: 'secret1', next: 'nouveau-secret' })).status).toBe(401);              // no session
    const wrong = await post('/api/password', { current: 'not-it', next: 'nouveau-secret' }, u.token);
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).error).toMatch(/actuel incorrect/);
    expect((await post('/api/password', { current: 'secret1', next: 'court' }, u.token)).status).toBe(400);
    const ok = await post('/api/password', { current: 'secret1', next: 'nouveau-secret' }, u.token);
    expect(ok.status).toBe(200);
    const fresh = (await ok.json()).token;
    const me = t => fetch(url('/api/me'), { headers: { authorization: 'Bearer ' + t } });
    expect([(await me(u.token)).status, (await me(other)).status, (await me(fresh)).status]).toEqual([401, 401, 200]);   // every older session is closed
    expect((await post('/api/login', { name: u.name, password: 'secret1' })).status).toBe(401);
    expect((await post('/api/login', { name: u.name, password: 'nouveau-secret' })).status).toBe(200);
  });

  it('refuses a name that mixes alphabets, the way a name is made to read as another\'s', async () => {
    const mixed = await post('/api/register', { name: 'r\u0456da2', password: 'secret1' });   // a Cyrillic і among Latin letters
    expect(mixed.status).toBe(400);
    expect((await mixed.json()).error).toMatch(/Un seul alphabet/);
    expect((await post('/api/register', { name: '\u041c\u0430\u0440\u0438\u044f', password: 'secret1' })).status).toBe(200);   // one alphabet, not Latin: fine
    expect((await post('/api/register', { name: 'Hélène_2', password: 'secret1' })).status).toBe(200);                    // accents and digits are not another alphabet
  });

  it('pays a solo race by its level: 1.3 times the place on hard, 0.8 on easy, and says which', async () => {
    const race = { rank: 1, field: 6, finished: true, trackId: 'bourbon', charId: 'gege', time: 201.5 };
    const hard = await (await solo((await account()).token, { ...race, difficulty: 'hard' })).json();
    expect(hard).toMatchObject({ gained: 78, coins: 59 + 50, bonus: { level: 1.3 } });
    const easy = await (await solo((await account()).token, { ...race, difficulty: 'easy' })).json();
    expect(easy).toMatchObject({ gained: 48, coins: 36 + 50, bonus: { level: 0.8 } });
    const odd = await (await solo((await account()).token, { ...race, difficulty: { gain: 50 } })).json();
    expect(odd).toMatchObject({ gained: 60, coins: 45 + 50, bonus: { level: 1 } });
  });

  it('stops paying politicoins for solo races once the day\'s allowance is spent, and says so', async () => {
    const store = openFileStore(null), user = await store.createUser({ name: 'Marathon', hash: 'x' }), token = await store.createSession(user.id);
    let t = Date.UTC(2026, 0, 5, 0, 0, 0), coins = 0, capped = 0;
    const api = accountApi(store, { now: () => t });
    const call = (path, body) => new Promise(ok => {
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST', headers: { authorization: 'Bearer ' + token }, socket: {} });
      api(req, { writeHead() {}, end: out => ok(JSON.parse(out)) }, path);
    });
    for (let i = 0; i < 20; i++) {
      const { ticket } = await call('/api/race/start', {}); t += 150_000;
      const r = await call('/api/progress', { rank: 0, field: 6, finished: true, time: 140, pickups: 60, goals: 3, ticket });
      coins += r.coins - r.bonus.levelUpCoins - (r.bonus.daily ? DAILY_COINS : 0); if (r.bonus.capped) capped++; expect(r.gained).toBeGreaterThan(0);
    }
    expect(coins).toBe(SOLO_DAILY_COINS);                                // a forged perfect race every time still mints no more
    expect(capped).toBeGreaterThan(5);
  });

  it('keeps guests out of room creation and away from locked candidates', async () => {
    const g = await hello('Invité');
    g.send({ t: 'create' });
    expect((await g.next(m => m.t === 'error')).msg).toMatch(/Connectez-vous/);
    const host = await hello(await account());
    host.send({ t: 'create' }); const { room } = await host.next(isRoom(() => true));
    g.send({ t: 'join', code: room.code }); await g.next(isRoom(r => r.players.length === 2));
    g.send({ t: 'set', charId: 'thierry' });
    expect((await g.next(m => m.t === 'error')).msg).toMatch(/invité/);
    host.send({ t: 'set', charId: 'thierry' });
    expect((await host.next(m => m.t === 'error')).msg).toMatch(/débloqué/);
    g.close(); host.close();
  });

  it('awards experience to the accounts in a team race', async () => {
    const u = await account();
    const a = await hello(u), b = await hello('Guest');
    a.send({ t: 'create' }); const { room } = await a.next(isRoom(() => true));
    b.send({ t: 'join', code: room.code }); await a.next(isRoom(r => r.players.length === 2));
    b.send({ t: 'set', ready: true }); await a.next(isRoom(r => r.players[1]?.ready));
    a.send({ t: 'start' }); await a.next(isRoom(r => r.phase === 'race'));
    const race = races.at(-1);
    const slotA = race.roster.findIndex(s => s.playerId === a.welcome.id), slotB = race.roster.findIndex(s => s.playerId === b.welcome.id);
    race.io.done({
      ranking: [{ slot: slotA, rank: 0, finished: true, team: 'bleu', isAI: false, time: 130, bestLap: 41.5 }, { slot: slotB, rank: 1, finished: true, team: 'rouge', isAI: false }],
      teams: [{ team: 'bleu', points: 10, drivers: [slotA] }, { team: 'rouge', points: 8, drivers: [slotB] }],
    });
    const p = await a.next(m => m.t === 'profile');
    expect(p.gained).toBe(70 + 20);          // winner, and the winning team
    expect(p.profile.xp).toBe(90);
    expect(p.coins).toBe(60 + 20 + 50);      // first place, the winning team, the first race of the day
    expect(p.bonus).toEqual({ daily: true, levelUp: false, levelUpCoins: 0, pickups: 0, goals: 0, goalXp: 0, goalCoins: 0, streak: 1, streakCoins: 0, capped: false, level: 1 });   // a team race has no level: 1
    expect(p.profile.coins).toBe(130);
    expect(p.profile.stats).toMatchObject({ races: 1, wins: 1, podiums: 1, finished: 1, team: 1, teamWins: 1, solo: 0, bestLap: { elysee: 41.5 }, bestTime: { elysee: 130 } });
    expect(b.seen.some(m => m.t === 'profile')).toBe(false);
    a.close(); b.close();
  });
});

describe('friends', () => {
  it('requests, accepts, shows who is online and where, and invites into a room', async () => {
    const ua = await account('Ami'), ub = await account('Amie');
    const a = await hello(ua), b = await hello(ub);
    a.send({ t: 'friendAdd', name: ub.name });
    expect((await a.next(m => m.t === 'notice')).msg).toMatch(/Demande envoyée/);
    const incoming = await b.next(m => m.t === 'friends' && m.list.some(f => f.status === 'incoming'));
    expect(incoming.list[0]).toMatchObject({ name: ua.name, status: 'incoming', online: false });

    a.send({ t: 'invite', id: b.welcome.profile.id });
    expect((await a.next(m => m.t === 'error')).msg).toMatch(/salle/);

    b.send({ t: 'friendAccept', id: incoming.list[0].id });
    const fa = await a.next(m => m.t === 'friends' && m.list.some(f => f.status === 'friend'));
    expect(fa.list[0]).toMatchObject({ name: ub.name, online: true, room: null });

    a.send({ t: 'create' }); const { room } = await a.next(isRoom(() => true));
    await b.next(m => m.t === 'friends' && m.list[0]?.room === room.code);
    a.send({ t: 'invite', id: b.welcome.profile.id });
    const inv = await b.next(m => m.t === 'invite');
    expect(inv).toMatchObject({ from: { name: ua.name }, code: room.code });

    b.close();
    await a.next(m => m.t === 'friends' && m.list[0]?.online === false);
    a.send({ t: 'friendRemove', id: b.welcome.profile.id });
    await a.next(m => m.t === 'friends' && m.list.length === 0);
    a.close();
  });

  it('turns two crossed requests into a friendship, and refuses strangers and guests', async () => {
    const ua = await account(), ub = await account();
    const a = await hello(ua), b = await hello(ub), g = await hello('Anonyme');
    a.send({ t: 'friendAdd', name: ub.name }); await a.next(m => m.t === 'notice');
    b.send({ t: 'friendAdd', name: ua.name });
    expect((await b.next(m => m.t === 'notice')).msg).toMatch(/maintenant ami/);
    a.send({ t: 'friendAdd', name: 'PersonneIci' });
    expect((await a.next(m => m.t === 'error')).msg).toMatch(/Aucun compte/);
    g.send({ t: 'friendAdd', name: ua.name });
    expect((await g.next(m => m.t === 'error')).msg).toMatch(/Connectez-vous/);
    a.close(); b.close(); g.close();
  });
});

// DEC-052: a race's controls and the round-trip pings go past the per-connection queue,
// snapshots go out already stringified and skip a socket that has not drained.
describe('race traffic', () => {
  /** A server of its own (options for startServer), an account in a room of its own, and the race started there. */
  async function racing(opts = {}) {
    const store = opts.store ?? openFileStore(null);
    const own = await startServer({ port: 0, host: '127.0.0.1', staticDir: dir, runRace: fakeRace, loginTries: 1000, ...opts, store });
    const r = await fetch(`http://127.0.0.1:${own.port}/api/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Pilote' + (++seq), password: 'secret1' }) });
    const { token } = await r.json();
    const c = client(own.port); await c.open;
    c.send({ t: 'hello', protocol: 4, token }); const welcome = await c.next(m => m.t === 'welcome', 5000);
    c.send({ t: 'create' }); await c.next(isRoom(() => true));
    c.send({ t: 'start' }); await c.next(isRoom(room => room.phase === 'race'));
    return { own, c, token, welcome, race: races.at(-1) };
  }

  it('answers a ping at once with its number and time', async () => {
    const c = await hello('Pingueur');
    c.send({ t: 'ping', n: 7, at: 1234.5 });
    expect(await c.next(m => m.t === 'pong')).toEqual({ t: 'pong', n: 7, at: 1234.5 });
    c.close();
  });

  it('hands an input to the race, and answers a ping, while a slow hello is still being looked up', async () => {
    const base = openFileStore(null); let slow = false;
    const store = { ...base, sessionUser: t => (slow ? new Promise(ok => setTimeout(() => ok(base.sessionUser(t)), 400)) : base.sessionUser(t)) };
    const { own, c, token, race } = await racing({ store });
    try {
      slow = true;
      c.send({ t: 'hello', protocol: 4, token });                                    // a re-login: the store takes 400 ms
      c.send({ t: 'input', seq: 1, c: { throttle: true } });
      c.send({ t: 'ping', n: 1, at: 1 });
      await c.next(m => m.t === 'pong', 300);                           // well before the hello's answer
      expect(race.inputs.map(([, m]) => m)).toEqual([{ t: 'input', seq: 1, c: { throttle: true } }]);
      expect(c.seen.some(m => m.t === 'welcome')).toBe(false);
      await c.next(m => m.t === 'welcome', 2000);
    } finally { c.close(); await own.close(); }
  });

  it('holds inputs back by POLITIKART_TEST_DELAY_MS when it is set, and only then', async () => {
    const { own, c, race } = await racing({ inputDelayMs: 150 });
    try {
      const t = Date.now();
      c.send({ t: 'input', seq: 1, c: {} });
      c.send({ t: 'ping', n: 1, at: 1 }); await c.next(m => m.t === 'pong');   // pings are not held back
      expect(race.inputs).toHaveLength(0);
      for (let n = 0; n < 40 && !race.inputs.length; n++) await new Promise(ok => setTimeout(ok, 25));
      expect(race.inputs).toHaveLength(1);
      expect(Date.now() - t).toBeGreaterThanOrEqual(140);
    } finally { c.close(); await own.close(); }
  });

  it('sends a stringified snapshot as it is, and skips it for a socket over the backlog limit', async () => {
    const open = await racing();
    try {
      open.race.io.sendRaw(open.welcome.id, '{"t":"snap","s":{"tk":3},"ev":[],"fx":[]}');
      expect(await open.c.next(m => m.t === 'snap')).toEqual({ t: 'snap', s: { tk: 3 }, ev: [], fx: [] });
    } finally { open.c.close(); await open.own.close(); }
    const full = await racing({ maxBuffered: -1 });                     // every socket counts as backed up
    try {
      full.race.io.sendRaw(full.welcome.id, '{"t":"snap","s":{"tk":3},"ev":[],"fx":[]}');
      full.race.io.send(full.welcome.id, { t: 'notice', msg: 'après' });  // the other messages still go
      await full.c.next(m => m.t === 'notice' && m.msg === 'après');
      expect(full.c.seen.some(m => m.t === 'snap')).toBe(false);
    } finally { full.c.close(); await full.own.close(); }
  });

  it('holds the seat of a socket that closes mid-race, and gives it back to the page that returns with its token', async () => {
    const calls = [];
    const watched = (room, roster, io) => ({ ...fakeRace(room, roster, io), away: id => calls.push(['away', id]), back: id => calls.push(['back', id]) });
    const { own, c, token, welcome, race } = await racing({ runRace: watched, holdMs: 2000 });
    try {
      expect(welcome.resume).toEqual(expect.any(String));
      c.close();
      for (let n = 0; n < 40 && !calls.length; n++) await new Promise(ok => setTimeout(ok, 10));
      expect(calls).toEqual([['away', welcome.id]]);                    // the AI takes the wheel; nobody left
      expect(race.left).toEqual([]);
      expect(own.rooms.size).toBe(1);
      // somebody else's token, or another account with the right token, does not get the seat
      const thief = client(own.port); await thief.open;
      thief.send({ t: 'hello', protocol: 4, name: 'Voleur', resume: welcome.resume });
      expect((await thief.next(m => m.t === 'welcome')).resumed).toBeUndefined();
      thief.close();
      // the same account on a new socket: the same player id, the room as it is, the race told
      const back = client(own.port); await back.open;
      back.send({ t: 'hello', protocol: 4, token, resume: welcome.resume });
      const again = await back.next(m => m.t === 'welcome');
      expect(again).toMatchObject({ id: welcome.id, resumed: true });
      expect(again.resume).not.toBe(welcome.resume);                    // a token serves once
      expect(await back.next(m => m.t === 'room')).toMatchObject({ room: { phase: 'race' } });
      expect(calls.at(-1)).toEqual(['back', welcome.id]);
      back.send({ t: 'input', seq: 1, c: { throttle: true } }); back.send({ t: 'ping', n: 1, at: 1 }); await back.next(m => m.t === 'pong');
      expect(race.inputs.at(-1)).toEqual([welcome.id, { t: 'input', seq: 1, c: { throttle: true } }]);
      race.io.sendRaw(welcome.id, '{"t":"snap","s":{"tk":9},"ev":[],"fx":[]}');
      expect(await back.next(m => m.t === 'snap')).toMatchObject({ s: { tk: 9 } });
      back.close();
    } finally { await own.close(); }
  });

  it('lets the seat go when nobody comes back in time, and at once when no hold is asked', async () => {
    const held = await racing({ holdMs: 150 });
    try {
      held.c.close();
      await new Promise(ok => setTimeout(ok, 60));
      expect(held.race.left).toEqual([]);                               // still held
      for (let n = 0; n < 60 && !held.race.left.length; n++) await new Promise(ok => setTimeout(ok, 10));
      expect(held.race.left).toEqual([held.welcome.id]);
      expect(held.own.rooms.size).toBe(0);
      const late = client(held.own.port); await late.open;
      late.send({ t: 'hello', protocol: 4, token: held.token, resume: held.welcome.resume });
      expect((await late.next(m => m.t === 'welcome')).resumed).toBeUndefined();
      late.close();
    } finally { await held.own.close(); }
    const none = await racing();
    try {
      none.c.close();
      for (let n = 0; n < 40 && !none.race.left.length; n++) await new Promise(ok => setTimeout(ok, 10));
      expect(none.race.left).toEqual([none.welcome.id]);
    } finally { await none.own.close(); }
  });

  it('sends a hidden page one snapshot in fifteen, and the whole stream again once it shows', async () => {
    const { own, c, race, welcome } = await racing();
    try {
      const snap = tk => race.io.sendRaw(welcome.id, '{"t":"snap","s":{"tk":' + tk + '},"ev":[],"fx":[]}');
      const flushed = async () => { race.io.send(welcome.id, { t: 'notice', msg: 'fin' }); await c.next(m => m.t === 'notice' && m.msg === 'fin'); };
      const ticks = () => c.seen.filter(m => m.t === 'snap').map(m => m.s.tk);
      c.send({ t: 'vis', hidden: true }); c.send({ t: 'ping', n: 1, at: 1 }); await c.next(m => m.t === 'pong');
      for (let tk = 1; tk <= 45; tk++) snap(tk);
      await flushed();
      expect(ticks()).toEqual([15, 30, 45]);
      c.send({ t: 'vis', hidden: false }); c.send({ t: 'ping', n: 2, at: 1 }); await c.next(m => m.t === 'pong' && m.n === 2);
      for (let tk = 46; tk <= 50; tk++) snap(tk);
      await flushed();
      expect(ticks().slice(3)).toEqual([46, 47, 48, 49, 50]);
    } finally { c.close(); await own.close(); }
  });
});
