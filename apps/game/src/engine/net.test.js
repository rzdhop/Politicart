import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addFriend, clearInvite, connect, createRoom, disconnect, getNet, inviteFriend, joinRoom, onNet, onPong, onProfile, onRace, onSnap, probe, PROBE_BACKOFF, probeServer, sendInput, sendPing, serverUrl, setTransport, waitForServer } from './net.js';

// A stand-in WebSocket: records what is sent and lets the test play the server.
class FakeSocket {
  static last = null;
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; FakeSocket.last = this; }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen?.(); }
  serve(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
}

beforeEach(() => { setTransport(FakeSocket); });
afterEach(() => { disconnect(); });

describe('net client', () => {
  it('derives the socket URL from the page origin', () => {
    expect(serverUrl({ protocol: 'http:', host: '192.168.1.20:8080' })).toBe('ws://192.168.1.20:8080/ws');
    expect(serverUrl({ protocol: 'https:', host: 'politikart.onrender.com' })).toBe('wss://politikart.onrender.com/ws');
  });

  it('points at a remote server when the build names one', () => {
    const pages = { protocol: 'https:', host: 'rzdhop.github.io' };
    expect(serverUrl(pages, 'https://kr.onrender.com')).toBe('wss://kr.onrender.com/ws');
    expect(serverUrl(pages, 'https://kr.onrender.com/')).toBe('wss://kr.onrender.com/ws');
    expect(serverUrl(pages, 'http://192.168.1.20:8080')).toBe('ws://192.168.1.20:8080/ws');
  });

  it('probes the remote server rather than the page when the build names one', async () => {
    const asked = [];
    const fetchImpl = async u => { asked.push(u); return { ok: true, json: async () => ({ kr: 'server' }) }; };
    expect(await probeServer(fetchImpl, 'https://kr.onrender.com/')).toBe(true);
    expect(await probeServer(fetchImpl)).toBe(true);
    expect(asked).toEqual(['https://kr.onrender.com/api/kr', './api/kr']);
  });

  it('detects the game server only from its own probe', async () => {
    expect(await probeServer(async () => ({ ok: true, json: async () => ({ kr: 'server' }) }))).toBe(true);
    expect(await probeServer(async () => ({ ok: true, json: async () => { throw new Error('html'); } }))).toBe(false);
    expect(await probeServer(async () => ({ ok: false }))).toBe(false);
    expect(await probeServer(async () => { throw new Error('offline'); })).toBe(false);
    expect(await probeServer(undefined)).toBe(false);
  });

  it('tells a game server from a page without one and from a host that does not answer', async () => {
    const up = { ok: true, status: 200, json: async () => ({ kr: 'server', protocol: 5 }) };
    expect(await probe(async () => up)).toEqual({ status: 'up', protocol: 5 });
    expect(await probe(async () => ({ ok: true, status: 200, json: async () => ({ kr: 'server' }) }))).toEqual({ status: 'up', protocol: 0 });
    // The static build's host answers 404, a dev server answers its HTML: no game server, and asking again would not help.
    expect((await probe(async () => ({ ok: false, status: 404 }))).status).toBe('absent');
    expect((await probe(async () => ({ ok: true, status: 200, json: async () => { throw new Error('html'); } }))).status).toBe('absent');
    expect((await probe(null)).status).toBe('absent');
    // A sleeping host: its proxy's 502/503, or no connection at all.
    expect((await probe(async () => ({ ok: false, status: 503 }))).status).toBe('down');
    expect((await probe(async () => { throw new Error('offline'); })).status).toBe('down');
  });

  /** A clock the test advances by hand: `set` queues, `run(ms)` fires what is due. */
  function fakeClock() {
    let now = 0, seq = 0; const due = new Map();
    return {
      timers: { set: (f, ms) => { due.set(++seq, { f, at: now + ms }); return seq; }, clear: id => { due.delete(id); }, now: () => now },
      pending: () => due.size,
      async run(ms) {
        const end = now + ms;
        for (;;) {
          for (let i = 0; i < 10; i++) await Promise.resolve();
          const next = [...due.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
          if (!next) break;
          now = next[1].at; due.delete(next[0]); next[1].f();
        }
        now = end;
      },
    };
  }

  it('asks a sleeping host again with a growing pause until it wakes, and says once that it is slow', async () => {
    const clock = fakeClock(); let asked = 0, slow = 0;
    const fetchImpl = async () => { asked++; if (asked < 4) throw new Error('refused'); return { ok: true, status: 200, json: async () => ({ kr: 'server', protocol: 5 }) }; };
    const waiting = waitForServer({ fetchImpl, onSlow: () => { slow++; }, timers: clock.timers });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(asked).toBe(1);
    await clock.run(PROBE_BACKOFF[0]); expect(asked).toBe(2); expect(slow).toBe(0);
    await clock.run(PROBE_BACKOFF[1]); expect(asked).toBe(3); expect(slow).toBe(1);   // 3 s in: past the 1.5 s notice
    await clock.run(PROBE_BACKOFF[2]); expect(asked).toBe(4);
    expect(await waiting).toEqual({ status: 'up', protocol: 5 });
    expect(slow).toBe(1);
    expect(clock.pending()).toBe(0);                                                  // no timer left behind
  });

  it('does not call a quick answer slow, and stops at once on a page without a game server', async () => {
    const clock = fakeClock(); let slow = 0, asked = 0;
    const answer = await waitForServer({ fetchImpl: async () => { asked++; return { ok: false, status: 404 }; }, onSlow: () => { slow++; }, timers: clock.timers });
    expect(answer.status).toBe('absent');
    await clock.run(120000);
    expect([asked, slow, clock.pending()]).toEqual([1, 0, 0]);
  });

  it('gives up on a host that never answers once its time is spent', async () => {
    const clock = fakeClock(); let asked = 0;
    const waiting = waitForServer({ fetchImpl: async () => { asked++; throw new Error('refused'); }, timers: clock.timers, budgetMs: 20000 });
    await clock.run(60000);
    expect((await waiting).status).toBe('down');
    expect(asked).toBe(5);                                                            // at 0, 1, 3, 7 and 15 s; the next would fall past 20 s
    expect(clock.pending()).toBe(0);
  });

  it('abandons a request a host holds for too long and asks again', async () => {
    const clock = fakeClock(); const signals = [];
    const fetchImpl = (u, init) => new Promise((ok, fail) => {
      signals.push(init.signal);
      if (signals.length === 2) ok({ ok: true, status: 200, json: async () => ({ kr: 'server', protocol: 5 }) });
      else init.signal.addEventListener('abort', () => fail(new Error('aborted')));
    });
    const waiting = waitForServer({ fetchImpl, timers: clock.timers, attemptMs: 5000 });
    await clock.run(5000); expect(signals[0].aborted).toBe(true);
    await clock.run(PROBE_BACKOFF[0]);
    expect((await waiting).status).toBe('up');
  });

  it('comes back to its room after a lost socket: the same seat with the welcome\'s token, or the room given up', () => {
    vi.useFakeTimers();
    try {
      connect('ws://x/ws', 'Alice');
      const first = FakeSocket.last; first.open();
      first.serve({ t: 'welcome', id: 'me', resume: 'tok-1' });
      first.serve({ t: 'room', room: { code: 'ABCD', phase: 'race', players: [] } });
      first.close();                                               // a proxy reset the socket
      expect(getNet()).toMatchObject({ status: 'reconnecting', room: { code: 'ABCD' }, error: null });
      expect(FakeSocket.last).toBe(first);                         // not at once
      vi.advanceTimersByTime(400);
      const second = FakeSocket.last; expect(second).not.toBe(first);
      second.close();                                              // the server is not back yet: another try, later
      expect(getNet().status).toBe('reconnecting');
      vi.advanceTimersByTime(800);
      const third = FakeSocket.last; expect(third).not.toBe(second);
      third.open();
      expect(third.sent[0]).toEqual({ t: 'hello', name: 'Alice', protocol: 5, resume: 'tok-1' });
      third.serve({ t: 'welcome', id: 'me', resume: 'tok-2', resumed: true });
      third.serve({ t: 'room', room: { code: 'ABCD', phase: 'race', players: [] } });
      expect(getNet()).toMatchObject({ status: 'open', id: 'me', room: { code: 'ABCD' } });
      // lost again, and this time the seat is no longer held: the room is given up, with the reason
      third.close(); vi.advanceTimersByTime(400);
      const fourth = FakeSocket.last; fourth.open();
      expect(fourth.sent[0]).toMatchObject({ t: 'hello', resume: 'tok-2' });
      fourth.serve({ t: 'welcome', id: 'other', resume: 'tok-3' });
      expect(getNet()).toMatchObject({ status: 'open', id: 'other', room: null });
      expect(getNet().error).toMatch(/perdue/);
      // out of a room, a lost socket is just closed
      fourth.close();
      expect(getNet().status).toBe('closed');
    } finally { vi.useRealTimers(); }
  });

  it('gives the room up after its last try', () => {
    vi.useFakeTimers();
    try {
      connect('ws://x/ws', 'Alice');
      const first = FakeSocket.last; first.open();
      first.serve({ t: 'welcome', id: 'me', resume: 'tok-1' });
      first.serve({ t: 'room', room: { code: 'ABCD', phase: 'race', players: [] } });
      first.close();
      for (let n = 0; n < 5; n++) { vi.advanceTimersByTime(7000); expect(getNet().status).toBe('reconnecting'); FakeSocket.last.close(); }
      expect(getNet()).toMatchObject({ status: 'closed', room: null });
    } finally { vi.useRealTimers(); }
  });

  it('says hello on open and mirrors the room the server sends', () => {
    const seen = []; const off = onNet(v => seen.push(v.status));
    connect('ws://x/ws', 'Alice');
    const s = FakeSocket.last;
    expect(getNet().status).toBe('connecting');
    s.open();
    expect(s.sent[0]).toEqual({ t: 'hello', name: 'Alice', protocol: 5 });
    s.serve({ t: 'welcome', id: 'me' });
    s.serve({ t: 'room', room: { code: 'ABCD', players: [] } });
    expect(getNet()).toMatchObject({ status: 'open', id: 'me', room: { code: 'ABCD' } });
    s.serve({ t: 'error', msg: 'Ce candidat est déjà pris.' });
    expect(getNet().error).toMatch(/déjà pris/);
    expect(seen).toEqual(['connecting', 'open', 'open', 'open', 'open']);
    off();
  });

  it('sends commands only on an open socket', () => {
    connect('ws://x/ws', 'Bob'); const s = FakeSocket.last;
    joinRoom('ABCD');
    expect(s.sent).toEqual([]);
    s.open(); joinRoom('ABCD'); sendInput({ throttle: true }, 1, 0, 17); sendPing(3, 1500);
    expect(s.sent.slice(1)).toEqual([{ t: 'join', code: 'ABCD' }, { t: 'input', seq: 17, c: { throttle: true }, item: 1, power: 0 }, { t: 'ping', n: 3, at: 1500 }]);
  });

  it("sends the player's kart style with create and join", () => {
    connect('ws://x/ws', 'Bob'); const s = FakeSocket.last; s.open();
    createRoom({ number: 7 }); joinRoom('ABCD', { wheels: 'gold' });
    expect(s.sent.slice(1)).toEqual([{ t: 'create', style: { number: 7 } }, { t: 'join', code: 'ABCD', style: { wheels: 'gold' } }]);
  });

  it('hands race traffic to the race handlers', () => {
    const races = [], snaps = [], pongs = [];
    onRace(m => races.push(m)); onSnap(m => snaps.push(m)); onPong(m => pongs.push(m));
    connect('ws://x/ws', 'C'); const s = FakeSocket.last; s.open();
    s.serve({ t: 'race', trackIdx: 1, roster: [], you: 4 });
    s.serve({ t: 'snap', s: { tk: 3 } });
    s.serve({ t: 'pong', n: 2, at: 99 });
    expect(races[0].you).toBe(4);
    expect(snaps[0].s.tk).toBe(3);
    expect(pongs).toEqual([{ t: 'pong', n: 2, at: 99 }]);
  });

  it('reports a lost connection and forgets the room', () => {
    connect('ws://x/ws', 'D'); const s = FakeSocket.last; s.open();
    s.serve({ t: 'room', room: { code: 'ABCD' } });
    s.close();
    expect(getNet()).toMatchObject({ status: 'closed', room: null });
    expect(getNet().error).toMatch(/perdue/);
  });
});

describe('the social side of the connection', () => {
  it('says hello with the session token, and again when it changes', () => {
    connect('ws://x/ws', 'Guest', 'tok1'); const sock = FakeSocket.last; sock.open();
    expect(sock.sent[0]).toEqual({ t: 'hello', name: 'Guest', token: 'tok1', protocol: 5 });
    connect('ws://x/ws', 'Guest', null);
    expect(sock.sent.at(-1)).toEqual({ t: 'hello', name: 'Guest', protocol: 5 });
  });

  it('hands profiles to the store and asks for the friends of an account', () => {
    const got = []; onProfile((p, g) => got.push([p?.name ?? null, g]));
    connect('ws://x/ws', 'A', 'tok'); const sock = FakeSocket.last; sock.open();
    sock.serve({ t: 'welcome', id: 'c1', profile: { name: 'Alice', level: 1 } });
    expect(sock.sent.at(-1)).toEqual({ t: 'friends' });
    sock.serve({ t: 'profile', profile: { name: 'Alice', level: 2 }, gained: 70 });
    expect(got).toEqual([['Alice', 0], ['Alice', 70]]);
  });

  it('passes what a race paid in politicoins, and its bonuses, along with the profile', () => {
    const got = []; onProfile((p, g, c, b) => got.push([p?.name ?? null, g, c, b]));
    connect('ws://x/ws', 'A', 'tok'); const sock = FakeSocket.last; sock.open();
    sock.serve({ t: 'welcome', id: 'c1', profile: { name: 'Alice', level: 1, coins: 0 } });
    sock.serve({ t: 'profile', profile: { name: 'Alice', level: 2, coins: 310 }, gained: 70, coins: 310, bonus: { daily: true, levelUp: true, levelUpCoins: 200 } });
    sock.serve({ t: 'profile', profile: { name: 'Alice', level: 2, coins: 999 } });     // an admin's grant: no race, no bonus
    expect(got).toEqual([
      ['Alice', 0, 0, null],
      ['Alice', 70, 310, { daily: true, levelUp: true, levelUpCoins: 200 }],
      ['Alice', 0, 0, null],
    ]);
  });

  it('keeps the friend list, invitations and notices in the view', () => {
    connect('ws://x/ws', 'A', 'tok'); const sock = FakeSocket.last; sock.open();
    sock.serve({ t: 'friends', list: [{ id: 'u2', name: 'Bob', status: 'friend', online: true }] });
    expect(getNet().friends.map(f => f.name)).toEqual(['Bob']);
    sock.serve({ t: 'invite', from: { id: 'u2', name: 'Bob' }, code: 'ABCD' });
    expect(getNet().invite).toEqual({ from: { id: 'u2', name: 'Bob' }, code: 'ABCD' });
    clearInvite(); expect(getNet().invite).toBeNull();
    sock.serve({ t: 'notice', msg: 'Demande envoyée.' });
    expect(getNet()).toMatchObject({ notice: 'Demande envoyée.', error: null });
    addFriend('Chloé'); inviteFriend('u2');
    expect(sock.sent.slice(-2)).toEqual([{ t: 'friendAdd', name: 'Chloé' }, { t: 'invite', id: 'u2' }]);
    sock.close();
    expect(getNet().friends).toEqual([]);
  });
});

describe('the protocol number', () => {
  it('is the game server\'s', async () => {
    const { readFileSync } = await import('node:fs');
    const server = readFileSync(new URL('../../../server/src/server.js', import.meta.url), 'utf8');
    const m = /^export const PROTOCOL = (\d+);/m.exec(server);
    expect(m, 'server.js declares PROTOCOL').not.toBeNull();
    const { PROTOCOL } = await import('./net.js');
    expect(PROTOCOL).toBe(Number(m[1]));
  });
});
