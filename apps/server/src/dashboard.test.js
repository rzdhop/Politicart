// The admin's dashboard (dashboard.js) on a real server: the routes, who may
// call them, bans and their effect on live sockets, closing rooms, kicking
// connections, the race counters, and the god seat over the WebSocket.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { hashPassword } from './accounts.js';
import { ensureAdmin } from './admin.js';
import { emptyStats, recordRace, recordSolo, flushStats } from './dashboard.js';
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
  const closed = new Promise(ok => ws.once('close', ok));
  return {
    ws, seen, open, closed,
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

let srv, store, adminPw;
const races = [];
const fakeRace = (room, roster, io) => {
  const r = { room: room.code, roster, io, stopped: false, gods: [], commands: [], left: [] };
  races.push(r);
  const grid = roster.map(({ charId, team, isAI, name, god }) => ({ charId, team, isAI, name, ...(god ? { god } : {}) }));
  return {
    grid, input() {}, leave: id => r.left.push(id), stop: () => { r.stopped = true; },
    addGod: (playerId, entry) => { r.gods.push([playerId, entry]); grid.push({ ...entry, team: null, isAI: false, god: true }); return true; },
    god: async (cmd, playerId) => { r.commands.push([cmd, playerId]); return cmd.cmd === 'nope' ? { ok: false, text: 'Commande inconnue.' } : { ok: true, text: 'fait : ' + cmd.cmd }; },
  };
};

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kr-dash-')); writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  adminPw = randomBytes(12).toString('hex');
  const admin = { user: 'rida', hash: await hashPassword(adminPw) };
  store = openFileStore(null);
  await ensureAdmin(store, admin, () => {});
  srv = await startServer({ port: 0, host: '127.0.0.1', staticDir: dir, runRace: fakeRace, store, loginTries: 1000, admin });
});
afterAll(() => srv.close());

const url = p => `http://127.0.0.1:${srv.port}${p}`;
const headers = token => ({ 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) });
const post = (p, body, token) => fetch(url(p), { method: 'POST', headers: headers(token), body: JSON.stringify(body) });
const get = (p, token) => fetch(url(p), { headers: headers(token) });
let seq = 0;
async function account(prefix = 'Dash') {
  const name = prefix + (++seq);
  const j = await (await post('/api/register', { name, password: 'secret1' })).json();
  return { name, token: j.token, profile: j.profile };
}
async function adminToken() { return (await (await post('/api/login', { name: 'rida', password: adminPw })).json()).token; }
async function hello(token) {
  const c = client(srv.port); await c.open; c.send({ t: 'hello', protocol: 4, token }); c.welcome = await c.next(m => m.t === 'welcome'); return c;
}

describe('who may use the dashboard', () => {
  it('answers 401 to everyone but the admin, on every route', async () => {
    const player = await account();
    for (const [method, path] of [['GET', '/api/admin/stats'], ['GET', '/api/admin/users'], ['GET', '/api/admin/live'], ['POST', '/api/admin/users/ban'], ['POST', '/api/admin/rooms/close'],
      ['GET', '/api/admin/user?id=x'], ['GET', '/api/admin/race?id=x'], ['POST', '/api/admin/grant'], ['POST', '/api/admin/revoke'], ['POST', '/api/admin/xp'], ['POST', '/api/admin/coins']]) {
      for (const token of [undefined, player.token, 'forged']) {
        const r = await fetch(url(path), { method, headers: headers(token), body: method === 'POST' ? '{}' : undefined });
        expect(r.status, method + ' ' + path).toBe(401);
      }
    }
  });
});

describe('statistics and accounts', () => {
  it('counts accounts, sockets and rooms, and lists users with level, presence and room', async () => {
    const token = await adminToken();
    const alice = await account('Alice'), bob = await account('Bob');
    const a = await hello(alice.token); a.send({ t: 'create' });
    const { room } = await a.next(isRoom(r => r.players.length === 1));

    const stats = await (await get('/api/admin/stats', token)).json();
    expect(stats.accounts.total).toBeGreaterThanOrEqual(3);
    expect(stats.accounts.new7d).toBe(stats.accounts.total);
    expect(stats.accounts.online).toBeGreaterThanOrEqual(1);
    expect(stats.live.rooms).toBeGreaterThanOrEqual(1);
    expect(stats.races).toMatchObject({ races: expect.any(Number), solo: expect.any(Number), recent: expect.any(Array) });
    expect(stats.top[0]).toMatchObject({ name: expect.any(String), level: expect.any(Number) });

    const { users } = await (await get('/api/admin/users?q=' + alice.name.toLowerCase(), token)).json();
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ name: alice.name, level: 1, coins: 0, online: true, room: room.code, banned: null });
    expect(users[0]).not.toHaveProperty('hash');
    expect(users[0].seen).toBeGreaterThan(0);
    const all = await (await get('/api/admin/users', token)).json();
    expect(all.users.some(u => u.name === bob.name && !u.online)).toBe(true);

    const live = await (await get('/api/admin/live', token)).json();
    expect(live.rooms.find(r => r.code === room.code)).toMatchObject({ phase: 'lobby', players: [expect.objectContaining({ name: alice.name })] });
    expect(live.connections.some(c => c.userId === alice.profile.id && c.room === room.code)).toBe(true);
    a.close();
  });

  it('bans an account, which closes its sockets, refuses its login and its token, until the ban is lifted', async () => {
    const token = await adminToken();
    const mallory = await account('Mallory');
    const m = await hello(mallory.token);
    const r = await post('/api/admin/users/ban', { id: mallory.profile.id, reason: 'triche' }, token);
    expect(r.status).toBe(200);
    expect((await r.json()).user.banned).toMatchObject({ reason: 'triche' });
    await m.closed;
    expect(m.seen.some(x => x.t === 'error' && /banni/.test(x.msg))).toBe(true);
    expect((await get('/api/me', mallory.token)).status).toBe(401);
    const login = await post('/api/login', { name: mallory.name, password: 'secret1' });
    expect(login.status).toBe(403);
    expect((await login.json()).error).toMatch(/banni.*triche/i);

    expect((await post('/api/admin/users/unban', { id: mallory.profile.id }, token)).status).toBe(200);
    expect((await post('/api/login', { name: mallory.name, password: 'secret1' })).status).toBe(200);
    expect((await post('/api/admin/users/ban', { id: 'nobody' }, token)).status).toBe(404);
    expect((await post('/api/admin/users/ban', {}, token)).status).toBe(400);
  });

  it('never lets the admin ban itself, and can close every session of an account', async () => {
    const token = await adminToken();
    const me = await (await get('/api/me', token)).json();
    expect((await post('/api/admin/users/ban', { id: me.profile.id }, token)).status).toBe(409);
    const carol = await account('Carol');
    expect((await post('/api/admin/users/logout', { id: carol.profile.id }, token)).status).toBe(200);
    expect((await get('/api/me', carol.token)).status).toBe(401);
    expect((await post('/api/login', { name: carol.name, password: 'secret1' })).status).toBe(200);   // not banned
  });
});

describe('rooms, connections and races', () => {
  it('closes a room, stops its race, and kicks one connection', async () => {
    const token = await adminToken();
    const dan = await account('Dan');
    const d = await hello(dan.token); d.send({ t: 'create' });
    const { room } = await d.next(isRoom(r => r.players.length === 1));
    d.send({ t: 'start' }); await d.next(isRoom(r => r.phase === 'race'));
    const race = races.at(-1);
    expect((await post('/api/admin/rooms/close', { code: room.code.toLowerCase() }, token)).status).toBe(200);
    expect(race.stopped).toBe(true);
    expect((await d.next(m => m.t === 'error')).msg).toMatch(/fermée/);
    expect((await post('/api/admin/rooms/close', { code: room.code }, token)).status).toBe(404);

    const live = await (await get('/api/admin/live', token)).json();
    const mine = live.connections.find(c => c.userId === dan.profile.id);
    expect(mine.room).toBeNull();
    expect((await post('/api/admin/connections/kick', { id: mine.id }, token)).status).toBe(200);
    await d.closed;
    expect((await post('/api/admin/connections/kick', { id: mine.id }, token)).status).toBe(404);
  });

  it('counts finished races and solo reports in the stats document', async () => {
    const s = openFileStore(null);
    expect(await s.getDoc('stats')).toBeNull();
    const room = { code: 'ABCD', trackIdx: 2 };
    const roster = [{ isAI: true }, { isAI: false, name: 'A' }, { isAI: false, god: true, name: 'Rida' }];
    await recordRace(s, { room, roster, results: { ranking: [{ name: 'A' }], teams: [{ team: 'bleu', points: 10 }] } });
    await recordRace(s, { room, roster, results: { ranking: [], teams: [], error: true } });
    await recordSolo(s);
    await flushStats(s);                                   // the document is written a few seconds after a change; now, here
    const doc = await s.getDoc('stats');
    expect(doc).toMatchObject({ races: 2, finished: 1, solo: 1, byTrack: { 2: 2 } });
    expect(doc.recent[1]).toMatchObject({ code: 'ABCD', trackIdx: 2, humans: 1, gods: 1, winner: 'A', teams: [{ team: 'bleu', points: 10 }] });
    expect(emptyStats()).toEqual({ races: 0, finished: 0, solo: 0, byTrack: {}, recent: [], days: {} });
  });

  it('remembers a race with its ranking, its drivers and its day, and counts two races that end together', async () => {
    const s = openFileStore(null);
    const room = { code: 'WXYZ', trackIdx: 1 };
    const roster = [{ isAI: false, name: 'A' }, { isAI: true, name: 'Bot' }];
    const results = { ranking: [{ rank: 0, slot: 0, name: 'A', charId: 'victor', team: 'bleu', isAI: false, finished: true, time: 91.23456, bestLap: 91.2 }, { rank: 1, slot: 1, name: 'Bot', charId: 'gege', team: 'rouge', isAI: true, finished: false, time: null }], teams: [] };
    const now = Date.UTC(2026, 11, 24, 12);
    await Promise.all([
      recordRace(s, { room, roster, results, drivers: ['u1', null], startedAt: now - 95_000, now }),
      recordRace(s, { room, roster, results, drivers: ['u2', null], startedAt: now - 60_000, now }),
      recordSolo(s, { user: { id: 'u1' }, now }),
    ]);
    await flushStats(s);                                   // the document is written a few seconds after a change; now, here
    const doc = await s.getDoc('stats');
    expect(doc.races).toBe(2);
    expect(doc.days['2026-12-24']).toEqual({ races: 2, solo: 1, users: ['u1', 'u2'] });
    const first = doc.recent[1];
    expect(first).toMatchObject({ code: 'WXYZ', duration: 95, humans: 1 });
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.ranking[0]).toMatchObject({ rank: 0, name: 'A', charId: 'victor', userId: 'u1', finished: true, time: 91.235, bestLap: 91.2 });
    expect(first.ranking[1]).toMatchObject({ isAI: true, userId: null, time: null });
  });

  it('counts a race the server ran, once it reports its results', async () => {
    const token = await adminToken();
    const before = (await (await get('/api/admin/stats', token)).json()).races.races;
    const eve = await account('Eve');
    const e = await hello(eve.token); e.send({ t: 'create' });
    await e.next(isRoom(r => r.players.length === 1));
    e.send({ t: 'start' }); await e.next(isRoom(r => r.phase === 'race'));
    races.at(-1).io.done({ ranking: [{ slot: 1, name: eve.name, rank: 0, finished: true, isAI: false, team: 'bleu' }], teams: [{ team: 'bleu', points: 10 }] });
    await e.next(m => m.t === 'results');
    await new Promise(r => setTimeout(r, 50));
    const after = (await (await get('/api/admin/stats', token)).json()).races;
    expect(after.races).toBe(before + 1);
    expect(after.recent[0]).toMatchObject({ winner: eve.name, humans: 1 });
    e.close();
  });
});

describe('absolute power over any room (DEC-031)', () => {
  it('enters a race in progress as a god, at once, and lists the race grid on the dashboard', async () => {
    const token = await adminToken();
    const host = await account('Racer');
    const h = await hello(host.token); h.send({ t: 'create' });
    const { room } = await h.next(isRoom(r => r.players.length === 1));
    h.send({ t: 'start' }); await h.next(isRoom(r => r.phase === 'race'));
    const race = races.at(-1);
    const g = await hello(token);
    g.send({ t: 'godJoin', code: room.code });
    await h.next(x => x.t === 'notice' && /course en dieu/.test(x.msg));
    expect(race.gods).toHaveLength(1);
    expect(race.gods[0][0]).toBe(g.welcome.id);
    expect(race.roster.map(s => s.charId)).not.toContain(race.gods[0][1].charId);       // a candidate the race does not drive
    const live = await (await get('/api/admin/live', token)).json();
    const listed = live.rooms.find(r => r.code === room.code);
    expect(listed.race).toHaveLength(7);
    expect(listed.race[6]).toMatchObject({ slot: 6, god: true });
    g.send({ t: 'godJoin', code: room.code });                                          // again: already driving, nothing new
    await new Promise(r => setTimeout(r, 50));
    expect(race.gods).toHaveLength(2);                                                  // asked twice; the real race refuses the second (race.test.js)
    h.close(); g.close();
  });

  it('runs race commands from the dashboard or the socket, and refuses them to anyone else', async () => {
    const token = await adminToken();
    const host = await account('Victim');
    const h = await hello(host.token); h.send({ t: 'create' });
    const { room } = await h.next(isRoom(r => r.players.length === 1));
    expect((await post('/api/admin/rooms/command', { code: room.code, cmd: { cmd: 'boost', target: 0 } }, token)).status).toBe(400);   // no race yet
    h.send({ t: 'start' }); await h.next(isRoom(r => r.phase === 'race'));
    const race = races.at(-1);
    const r = await post('/api/admin/rooms/command', { code: room.code, cmd: { cmd: 'stun', target: 'all' } }, token);
    expect(r.status).toBe(200); expect((await r.json()).text).toBe('fait : stun');
    expect(race.commands.at(-1)).toEqual([{ cmd: 'stun', target: 'all' }, undefined]);
    expect((await post('/api/admin/rooms/command', { code: room.code, cmd: { cmd: 'nope' } }, token)).status).toBe(400);
    expect((await post('/api/admin/rooms/command', { code: 'ZZZZ', cmd: { cmd: 'finish' } }, token)).status).toBe(400);
    expect((await post('/api/admin/rooms/command', { code: room.code, cmd: { cmd: 'finish' } }, host.token)).status).toBe(401);

    const g = await hello(token);
    g.send({ t: 'god', code: room.code, cmd: { cmd: 'finish' } });
    expect((await g.next(x => x.t === 'notice')).msg).toBe('fait : finish');
    h.send({ t: 'god', code: room.code, cmd: { cmd: 'finish' } });
    expect((await h.next(x => x.t === 'error')).msg).toMatch(/administrateur/);
    h.close(); g.close();
  });

  it('starts a room whose players are not ready, picks its circuit, moves and excludes its players', async () => {
    const token = await adminToken();
    const hostAcc = await account('Lazy');
    const h = await hello(hostAcc.token); h.send({ t: 'create' });
    const { room } = await h.next(isRoom(r => r.players.length === 1));
    const guest = client(srv.port); await guest.open; guest.send({ t: 'hello', protocol: 4, name: 'Invité' }); await guest.next(m => m.t === 'welcome');
    guest.send({ t: 'join', code: room.code });
    const both = await h.next(isRoom(r => r.players.length === 2));
    const guestId = both.room.players[1].id;
    h.send({ t: 'start' }); expect((await h.next(m => m.t === 'error')).msg).toMatch(/prêt/);   // the host cannot

    const cmd = c => post('/api/admin/rooms/command', { code: room.code, cmd: c }, token);
    expect((await cmd({ cmd: 'track', trackIdx: 2 })).status).toBe(200);
    await h.next(isRoom(r => r.trackIdx === 2));
    expect((await cmd({ cmd: 'team', id: guestId, team: 'bleu' })).status).toBe(200);
    await h.next(isRoom(r => r.players[1].team === 'bleu'));
    expect((await cmd({ cmd: 'char', id: guestId, charId: 'thierry' })).status).toBe(200);    // a guest, given a locked candidate
    await h.next(isRoom(r => r.players[1].charId === 'thierry'));
    expect((await cmd({ cmd: 'kick', id: guestId })).status).toBe(200);
    expect((await guest.next(m => m.t === 'error')).msg).toMatch(/Exclu/);
    await h.next(isRoom(r => r.players.length === 1));
    expect((await cmd({ cmd: 'kick', id: 'nobody' })).status).toBe(400);
    expect((await cmd({ cmd: 'start' })).status).toBe(200);                                  // nobody ready: forced
    await h.next(isRoom(r => r.phase === 'race'));
    expect((await cmd({ cmd: 'start' })).status).toBe(400);
    h.close(); guest.close();
  });

  it('lets the admin start and pick the circuit of a room it sits in, host or not, ready or not', async () => {
    const token = await adminToken();
    const hostAcc = await account('Slow');
    const h = await hello(hostAcc.token); h.send({ t: 'create' });
    const { room } = await h.next(isRoom(r => r.players.length === 1));
    const g = await hello(token); g.send({ t: 'join', code: room.code });
    await h.next(isRoom(r => r.players.length === 2));
    g.send({ t: 'track', trackIdx: 1 }); await h.next(isRoom(r => r.trackIdx === 1));
    g.send({ t: 'start' }); await h.next(isRoom(r => r.phase === 'race'));
    h.close(); g.close();
  });
});

describe('the god seat over the WebSocket (DEC-030)', () => {
  it('lets only the admin enter a room as a god, beyond the six, and flags the god in the grid', async () => {
    const token = await adminToken();
    const host = await account('Host');
    const h = await hello(host.token); h.send({ t: 'create' });
    const { room } = await h.next(isRoom(r => r.players.length === 1));

    const mortal = await account('Mortal'); const m = await hello(mortal.token);
    m.send({ t: 'godJoin', code: room.code });
    expect((await m.next(x => x.t === 'error')).msg).toMatch(/administrateur/);

    const g = await hello(token);
    g.send({ t: 'godJoin', code: 'ZZZZ' });
    expect((await g.next(x => x.t === 'error')).msg).toMatch(/Aucune salle/);
    g.send({ t: 'godJoin', code: room.code, style: { body: '#123456' } });
    const view = await g.next(isRoom(r => r.players.length === 2));
    const god = view.room.players.find(p => p.god);
    expect(god).toMatchObject({ name: 'rida', team: null, guest: false, style: { body: '#123456' } });
    expect((await h.next(x => x.t === 'notice')).msg).toMatch(/dieu/);

    g.send({ t: 'set', team: 'bleu' });
    expect((await g.next(x => x.t === 'error')).msg).toMatch(/dieu/);
    g.send({ t: 'set', ready: true, charId: 'thierry' });
    await h.next(isRoom(r => r.players[1].ready && r.players[1].charId === 'thierry'));
    h.send({ t: 'start' });
    await h.next(isRoom(r => r.phase === 'race'));
    const race = races.at(-1);
    expect(race.roster).toHaveLength(7);
    expect(race.roster.filter(s => s.isAI)).toHaveLength(5);
    expect(race.roster.find(s => s.god)).toMatchObject({ playerId: g.welcome.id, team: null });
    // the god's result earns no experience, no politicoins, no stats
    const { xp: xpBefore, coins: coinsBefore, stats: statsBefore } = (await (await get('/api/me', token)).json()).profile;
    race.io.done({ ranking: [{ slot: 6, name: 'rida', rank: 0, finished: true, isAI: false, team: null, god: true }, { slot: 5, name: host.name, rank: 1, finished: true, isAI: false, team: 'bleu' }], teams: [{ team: 'bleu', points: 8 }] });
    await g.next(x => x.t === 'results');
    await new Promise(r => setTimeout(r, 50));
    expect((await (await get('/api/me', token)).json()).profile).toMatchObject({ xp: xpBefore, coins: coinsBefore, stats: statsBefore });
    expect((await (await get('/api/me', host.token)).json()).profile).toMatchObject({ xp: expect.any(Number), coins: 45 + 50, stats: { races: 1, team: 0, solo: 1 } });   // second place, the first race of the day; the only human of the room (the god is no opponent): paid as a solo race, no team bonus
    expect((await (await get('/api/me', host.token)).json()).profile.xp).toBeGreaterThan(0);
    h.close(); m.close(); g.close();
  });
});

describe('one account and one race in full, and the admin’s gifts', () => {
  it('filters and sorts the accounts, and says how many match', async () => {
    const token = await adminToken();
    const a = await account('Filt'), b = await account('Filt');
    await store.addCoins(b.profile.id, 777);
    const online = await hello(a.token);
    const by = async qs => (await (await get('/api/admin/users?' + qs, token)).json());
    const on = await by('q=filt&filter=online');
    expect(on.users.map(u => u.name)).toEqual([a.name]);
    expect(on.total).toBe(1);
    expect((await by('q=filt&sort=coins')).users[0].name).toBe(b.name);
    expect((await by('q=filt&filter=banned')).users).toEqual([]);
    expect((await by('q=filt&filter=new')).total).toBe(2);
    online.close();
  });

  it('opens an account with its inventory, its stats and its races, and a race with its ranking', async () => {
    const token = await adminToken(); const u = await account('Full');
    await recordRace(store, { room: { code: 'FULL', trackIdx: 0 }, roster: [{ isAI: false, name: u.name }], drivers: [u.profile.id],
      results: { ranking: [{ rank: 0, slot: 0, name: u.name, charId: 'victor', isAI: false, finished: true, time: 80 }], teams: [] } });
    const r = await get('/api/admin/user?id=' + u.profile.id, token);
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.user).toMatchObject({ id: u.profile.id, name: u.name, level: 1, coins: 0 });
    expect(j.user.hash).toBeUndefined();
    expect(j.owned).toEqual({ chars: [], parts: [], trails: [] });
    expect(j.stats.races).toBe(0);
    expect(j.races[0]).toMatchObject({ code: 'FULL', mine: { rank: 0, time: 80 } });
    expect(j.races[0].ranking).toBeUndefined();
    const race = await (await get('/api/admin/race?id=' + j.races[0].id, token)).json();
    expect(race.race.ranking[0]).toMatchObject({ name: u.name, userId: u.profile.id });
    const listed = (await (await get('/api/admin/stats', token)).json()).races.recent.find(x => x.id === j.races[0].id);
    expect(listed).toMatchObject({ players: [u.name], userIds: [u.profile.id] });
    expect(listed.ranking).toBeUndefined();
    expect((await get('/api/admin/user?id=nobody', token)).status).toBe(404);
    expect((await get('/api/admin/race?id=nothing', token)).status).toBe(404);
  });

  it('gives a candidate, a part and a trail, tells the player, and takes them back', async () => {
    const token = await adminToken(); const u = await account('Gift');
    const c = await hello(u.token);
    const give = (kind, item, path = '/api/admin/grant') => post(path, { id: u.profile.id, kind, item }, token);
    const r = await give('char', 'lulu');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ changed: true, owned: { chars: ['lulu'] } });
    expect((await c.next(m => m.t === 'notice')).msg).toContain('Jean-Luc Mélèche');
    expect((await c.next(m => m.t === 'profile')).profile.owned.chars).toEqual(['lulu']);
    expect((await (await give('char', 'lulu')).json()).changed).toBe(false);      // idempotent
    await give('part', 'wheels:gold'); await give('trail', 'laser');
    expect((await store.user(u.profile.id)).owned).toEqual({ chars: ['lulu'], parts: ['wheels:gold'], trails: ['laser'] });
    // only what an inventory holds: a starter, a common, an unknown id or kind are refused
    for (const [kind, item] of [['char', 'victor'], ['char', 'nobody'], ['part', 'wheels:classic'], ['part', 'wheels'], ['trail', 'none'], ['coins', '5'], ['char', 5]]) {
      expect((await give(kind, item)).status, kind + '/' + item).toBe(400);
    }
    expect((await post('/api/admin/grant', { id: 'nobody', kind: 'char', item: 'lulu' }, token)).status).toBe(404);
    const back = await (await give('char', 'lulu', '/api/admin/revoke')).json();
    expect(back).toMatchObject({ changed: true, owned: { chars: [], parts: ['wheels:gold'], trails: ['laser'] } });
    expect((await (await give('char', 'lulu', '/api/admin/revoke')).json()).changed).toBe(false);
    // a player's own token never gives anything
    expect((await post('/api/admin/grant', { id: u.profile.id, kind: 'char', item: 'lulu' }, u.token)).status).toBe(401);
    c.close();
  });

  it('seeds a pre-economy account before a gift, so it keeps what its level had earned', async () => {
    const token = await adminToken(); const u = await account('Old');
    await store.addXp(u.profile.id, 100_000); await store.setOwned(u.profile.id, null);
    const r = await (await post('/api/admin/grant', { id: u.profile.id, kind: 'trail', item: 'laser' }, token)).json();
    expect(r.owned.trails).toEqual(['laser']);
    expect(r.owned.chars.length).toBeGreaterThan(3);
  });

  it('takes politicoins back, never below zero, and gives experience', async () => {
    const token = await adminToken(); const u = await account('Coin');
    const coins = async amount => (await (await post('/api/admin/coins', { id: u.profile.id, amount }, token)).json()).user?.coins;
    expect(await coins(300)).toBe(300);
    expect(await coins(-100)).toBe(200);
    expect(await coins(-5000)).toBe(0);
    for (const amount of [-1, 100_001, 1.5, 'x']) expect((await post('/api/admin/xp', { id: u.profile.id, amount }, token)).status).toBe(400);
    const xp = await (await post('/api/admin/xp', { id: u.profile.id, amount: 5000 }, token)).json();
    expect(xp.user.xp).toBe(5000);
    expect(xp.user.level).toBeGreaterThan(1);
  });
});

describe('the owner’s gifts (gifts.js)', () => {
  it('hands Sacha Jean-Luc Mélèche on the first profile, once, and says so on the socket', async () => {
    const j = await (await post('/api/register', { name: 'Sacha', password: 'secret1' })).json();
    expect(j.profile.owned.chars).toContain('lulu');
    const c = await hello(j.token);
    expect((await c.next(m => m.t === 'notice')).msg).toContain('Jean-Luc Mélèche');
    expect((await store.user(j.profile.id)).owned.chars.filter(x => x === 'lulu')).toHaveLength(1);
    c.close();
    const again = await hello(j.token);
    await expect(again.next(m => m.t === 'notice', 300)).rejects.toThrow();
    again.close();
    // nobody else gets it
    expect((await account('Sachaa')).profile.owned.chars).not.toContain('lulu');
  });
});

describe('nothing a client sends takes the server down', () => {
  it('answers 400 to a target no URL can be made of, and survives a frame over the limit', async () => {
    const { request } = await import('node:http');
    const status = await new Promise((ok, ko) => { const r = request({ host: '127.0.0.1', port: srv.port, path: '//' }, res => { res.resume(); ok(res.statusCode); }); r.on('error', ko); r.end(); });
    expect(status).toBe(400);
    const c = client(srv.port); await c.open;
    c.ws.send('x'.repeat(64 * 1024));
    await c.closed;
    expect((await get('/api/kr')).status).toBe(200);
  });

  it('echoes only numbers in a pong', async () => {
    const c = client(srv.port); await c.open;
    c.send({ t: 'ping', n: 'x'.repeat(5000), at: { big: 1 } });
    expect(await c.next(m => m.t === 'pong')).toEqual({ t: 'pong', n: 0, at: 0 });
    c.close();
  });
});
