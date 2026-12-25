// A whole race through the real worker thread, stepped as fast as possible.
import { describe, expect, it } from 'vitest';

import { CHARACTERS, TRACKS } from '../../game/src/engine/data.js';
import { buildKart } from '../../game/src/engine/kart.js';
import { decodeVfx } from '../../game/src/engine/netstate.js';
import { buildPilot } from '../../game/src/engine/pilot.js';
import { samplesOf } from '../../game/src/engine/track.js';
import { VFX_KINDS } from '../../game/src/engine/vfx.js';
import { Room } from './lobby.js';
import { runRace } from './race.js';

function harness() {
  const room = new Room('TEST'); room.join('alice', 'Alice'); room.join('bob', 'Bob');
  room.set('bob', { team: 'rouge' }); room.trackIdx = 0;
  const sent = [], raw = []; let done;
  const finished = new Promise(ok => { done = ok; });
  // snapshots come already stringified (sendRaw): kept as text, and parsed beside the other messages
  const io = { send: (id, m) => sent.push([id, m]), sendRaw: (id, text) => { raw.push([id, text]); sent.push([id, JSON.parse(text)]); }, broadcast: () => {}, done: r => done(r) };
  return { room, roster: room.roster(), sent, raw, io, finished };
}

/** Resolve once `ok()` holds, checking every 50 ms; reject after 10 s. */
async function until(ok, ms = 10_000) {
  for (let t = 0; t < ms; t += 50) { if (ok()) return; await new Promise(r => setTimeout(r, 50)); }
  throw new Error('condition not met within ' + ms / 1000 + ' s');
}

describe('a race in a worker', () => {
  it('tells each player their slot, streams snapshots, and drives their kart from their input', async () => {
    const { room, roster, sent, io } = harness();
    const race = runRace(room, roster, io, { fast: false });
    try {
      const starts = sent.filter(([, m]) => m.t === 'race');
      expect(starts.map(([id, m]) => [id, m.you])).toEqual([['alice', 4], ['bob', 5]]);
      expect(starts[0][1].roster).toHaveLength(6);
      // the race seed (DEC-049): one per race, the same to every player
      expect(Number.isInteger(starts[0][1].seed)).toBe(true);
      expect(starts[1][1].seed).toBe(starts[0][1].seed);
      race.input('alice', { c: { throttle: true } });
      race.input('bob', { c: {} });                      // idle controls, as a client sends from its first frame
      await new Promise(r => setTimeout(r, 5000));      // 3.6 s countdown, then about a second of racing
      const snaps = sent.filter(([id, m]) => id === 'alice' && m.t === 'snap').map(([, m]) => m);
      expect(snaps.length).toBeGreaterThan(90);           // ~30 Hz for 5 s
      const last = snaps.at(-1).s;
      expect(last.st).toBe('race');
      expect(last.k).toHaveLength(6);
      expect(last.k[4].s).toBeGreaterThan(5);           // alice accelerates
      expect(Math.abs(last.k[5].s)).toBeLessThan(1);    // bob never touched the throttle
      expect(snaps.some(m => m.fx.includes('go'))).toBe(true);
    } finally { race.stop(); }
  }, 15_000);

  it('keeps racing when an input carries a number no counter reaches', async () => {
    const { room, roster, sent, io } = harness();
    const race = runRace(room, roster, io, { fast: false });
    try {
      race.input('bob', { c: {} });
      // Number.isInteger(1e300) is true: read as a tick number, it used to spin the worker's loop for ever
      race.input('alice', { seq: 1e300, item: 1e300, power: 1e300, c: { throttle: true } });
      race.input('alice', { seq: 2 ** 53, c: { throttle: true } });
      await new Promise(r => setTimeout(r, 400));
      const before = sent.filter(([, m]) => m.t === 'snap').length;
      await new Promise(r => setTimeout(r, 600));
      expect(sent.filter(([, m]) => m.t === 'snap').length).toBeGreaterThan(before + 5);   // the worker still steps and reports
    } finally { race.stop(); }
  }, 15_000);

  it('echoes each player\'s numbered inputs as ack and n, with their own private block, one tick for each of theirs (DEC-052)', async () => {
    const { room, roster, sent, raw, io } = harness();
    const race = runRace(room, roster, io, { fast: false, hold: 0 });
    try {
      // alice numbers her ticks; she sends ten at once while the clock is still held, then the rest at intervals
      for (let q = 1; q <= 10; q++) race.input('alice', { seq: q, c: { throttle: true } });
      race.input('bob', { c: {} });                                   // bob does not number his: latest wins, no echo
      await until(() => sent.filter(([id, m]) => id === 'alice' && m.t === 'snap').length > 30);
      race.input('alice', { seq: 40, c: { throttle: true } });
      race.input('alice', { seq: 35, c: {} });                        // late and out of order: dropped
      await until(() => sent.filter(([id, m]) => id === 'alice' && m.t === 'snap' && m.ack >= 40).length > 5);
      const mine = sent.filter(([id, m]) => id === 'alice' && m.t === 'snap').map(([, m]) => m);
      const bobs = sent.filter(([id, m]) => id === 'bob' && m.t === 'snap').map(([, m]) => m);
      expect(mine[0]).toMatchObject({ ack: 10, n: mine[0].s.tk });     // the first tick took the newest controls queued, and kept them
      expect(mine.some(m => m.ack === 35)).toBe(false);
      // the server's kart stands for the client's tick ack + n - 1, three ticks further on each snapshot
      const at = mine.map(m => m.ack + m.n - 1);
      at.forEach((t, i) => { if (i) expect(t - at[i - 1]).toBe(mine[i].s.tk - mine[i - 1].s.tk); });
      expect(mine.every(m => m.me && Number.isInteger(m.me.lap))).toBe(true);
      expect(bobs.every(m => m.ack === undefined && m.n === undefined && m.me)).toBe(true);
      // each block is its owner's kart: its progress is that kart's place on the spline
      const last = mine.at(-1), hers = bobs.at(-1), N = samplesOf(TRACKS[0]);   // the lap's samples (DEC-061: grown with the circuit's scale)
      expect(last.me.pr).toBeCloseTo(last.me.lap + last.s.k[4].idx / N, 3);
      expect(hers.me.pr).toBeCloseTo(hers.me.lap + hers.s.k[5].idx / N, 3);
      expect(last.s.k[4].idx).not.toBe(last.s.k[5].idx);
      expect(mine.at(-1).s.k[4]).not.toHaveProperty('lap');            // the HUD-only fields travel in the block alone
      // one snapshot text for everyone, each player's part spliced on
      const tk = mine.at(-1).s.tk;
      const texts = raw.filter(([, t]) => t.includes('"tk":' + tk + ',')).map(([, t]) => t.slice(0, t.indexOf(',"ev":')));
      expect(texts).toHaveLength(2); expect(texts[0]).toBe(texts[1]);
      expect(raw[0][1].startsWith('{"t":"snap","s":{')).toBe(true);
    } finally { race.stop(); }
  }, 15_000);

  it('holds the clock until every driver has loaded', async () => {
    const { room, roster, sent, io } = harness();
    const race = runRace(room, roster, io, { fast: false, hold: 60_000 });
    const snaps = () => sent.filter(([id, m]) => id === 'alice' && m.t === 'snap');
    try {
      race.input('alice', { c: {} });                    // alice is up, bob is still building the circuit
      await new Promise(r => setTimeout(r, 2500));
      expect(snaps()).toHaveLength(0);                   // no tick, so no snapshot
      race.input('bob', { c: {} });
      await until(() => snaps().length > 20);            // about a second of countdown
      expect(snaps().at(-1)[1].s.st).toBe('countdown');
    } finally { race.stop(); }
  }, 15_000);

  it('starts anyway once the hold runs out, so a driver who never loads cannot stall the room', async () => {
    const { room, roster, sent, io } = harness();
    const race = runRace(room, roster, io, { fast: false, hold: 1000 });
    try {
      await until(() => sent.some(([, m]) => m.t === 'snap'));   // nobody ever reported
    } finally { race.stop(); }
  }, 15_000);

  it('lets the admin join the race in progress as a god, change it, and end it (DEC-031)', async () => {
    const { room, roster, sent, io, finished } = harness();
    const race = runRace(room, roster, io, { fast: false, hold: 0 });
    try {
      race.input('alice', { c: { throttle: true } }); race.input('bob', { c: {} });
      await until(() => sent.some(([, m]) => m.t === 'snap' && m.s.st === 'race'));
      expect(race.addGod('rida', { charId: 'thierry', name: 'Rida', style: { body: '#123456' } })).toBe(true);
      expect(race.addGod('rida', { charId: 'thierry', name: 'Rida' })).toBe(false);          // already driving
      // the others build the kart, the admin gets the grid and its slot
      expect(sent.find(([id, m]) => id === 'alice' && m.t === 'kartJoin')[1]).toMatchObject({ slot: 6, entry: { charId: 'thierry', god: true, team: null } });
      const start = sent.find(([id, m]) => id === 'rida' && m.t === 'race')[1];
      expect(start.you).toBe(6); expect(start.roster).toHaveLength(7);
      expect(start.seed).toBe(sent.find(([id, m]) => id === 'alice' && m.t === 'race')[1].seed);   // the god builds the same race
      expect(race.grid).toHaveLength(7); expect(roster).toHaveLength(7);
      await until(() => sent.some(([id, m]) => id === 'rida' && m.t === 'snap' && m.s.k.length === 7));
      const snap = sent.filter(([id, m]) => id === 'rida' && m.t === 'snap').at(-1)[1].s;
      expect(snap.k[6].gd).toBe(1); expect(snap.lp).toBe(1);   // one long lap (DEC-061)

      expect(await race.god({ cmd: 'stun', target: 'all', dur: 2 }, 'rida')).toMatchObject({ ok: true });
      expect(await race.god({ cmd: 'laps', laps: 5 }, 'rida')).toMatchObject({ ok: true });
      await until(() => sent.some(([id, m]) => id === 'alice' && m.t === 'snap' && m.s.lp === 5 && m.s.k[4].stun > 0));
      expect(sent.some(([id, m]) => id === 'alice' && m.t === 'snap' && m.ev.some(([, t]) => /INTERVENTION DIVINE/.test(t)))).toBe(true);
      expect(await race.god({ cmd: 'nope' }, 'rida')).toMatchObject({ ok: false });
      expect(await race.god({ cmd: 'finish' }, null)).toMatchObject({ ok: true, text: 'Course terminée.' });
      const { ranking } = await finished;
      expect(ranking).toHaveLength(7);
      expect(ranking.find(r => r.slot === 6)).toMatchObject({ name: 'Rida', god: true, points: 0 });
      expect(await race.god({ cmd: 'boost', target: 0 })).toMatchObject({ ok: false });
    } finally { race.stop(); }
  }, 20_000);

  it('sends the effects beside the sounds, recorded by a worker that builds none (DEC-053)', async () => {
    const { room, roster, sent, io } = harness();
    const race = runRace(room, roster, io, { fast: true, seed: 77 });
    const snaps = () => sent.filter(([id, m]) => id === 'alice' && m.t === 'snap').map(([, m]) => m);
    try {
      race.input('bob', { c: { throttle: true } });
      const effects = () => snaps().flatMap(m => m.vfx).map(decodeVfx);
      // the statuses travel with the karts, for every screen's auras (sl co ca ra sp rl)
      const statused = () => snaps().some(m => m.s.k.some(k => ['sl', 'co', 'ca', 'ra', 'sp', 'rl'].some(f => k[f] > 0)));
      // the AI's rolls are not seeded, so how soon it has thrown enough varies: race until it has, not for a fixed time
      await until(() => { const e = effects(); return e.length > 20 && e.some(x => x?.ty === 'windup') && statused(); }, 25_000);
      expect(snaps().every(m => Array.isArray(m.vfx))).toBe(true);
      expect(effects().every(e => e && VFX_KINDS.includes(e.ty) && (e.k === undefined || (e.k >= 0 && e.k < 6)))).toBe(true);
    } finally { race.stop(); }
  }, 30_000);

  it('runs to the finish when the drivers hand over to the AI, and scores the teams', async () => {
    const { room, roster, io, finished } = harness();
    const race = runRace(room, roster, io, { fast: true, seed: 77 });
    race.leave('alice'); race.leave('bob');
    const { ranking, teams } = await finished;
    expect(ranking.map(r => r.rank)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(ranking.filter(r => !r.isAI).map(r => r.name).sort()).toEqual(['Alice', 'Bob']);
    expect(ranking.filter(r => r.isAI).every(r => r.points === 0)).toBe(true);
    expect(teams.map(t => t.team).sort()).toEqual(['bleu', 'rouge']);
    const pts = Object.fromEntries(teams.map(t => [t.team, t.points]));
    const alice = ranking.find(r => r.name === 'Alice'), bob = ranking.find(r => r.name === 'Bob');
    expect(pts.bleu).toBe(alice.points);
    expect(pts.rouge).toBe(bob.points);
  }, 60_000);

  it('hands a driver who went quiet to the AI, says so in their snapshots and in the ranking', async () => {
    const { room, roster, sent, io, finished } = harness();
    const race = runRace(room, roster, io, { fast: true, seed: 77, idle: 10 });
    race.input('alice', { seq: 1, c: { throttle: true } });           // one message with the throttle held, then silence: a tab that was hidden
    race.leave('bob');
    const { ranking } = await finished;
    const mine = sent.filter(([id, m]) => id === 'alice' && m.t === 'snap').map(([, m]) => m);
    // (stepped as fast as possible, the worker runs many ticks before it reads her message: she may be away once before it lands)
    // her controls drove for ten seconds of race from that message, echoed as before...
    const driven = mine.filter(m => m.ack === 1);
    expect(driven.length).toBeGreaterThan(250);                         // 10 s of snapshots at 30 Hz, give or take the tick it landed on
    expect(driven.length).toBeLessThanOrEqual(301);
    expect(driven.every(m => m.afk === undefined && m.n > 0)).toBe(true);
    // ...then the AI's, to the end: no echo for her client to predict from, the flag instead, and a toast each time it took over
    const after = mine.slice(mine.lastIndexOf(driven.at(-1)) + 1);
    expect(after.length).toBeGreaterThan(300);
    expect(after.every(m => m.afk === 1 && m.ack === undefined && m.n === undefined && m.me)).toBe(true);
    const toasts = mine.flatMap(m => m.ev).filter(e => e[1] === 'PILOTE AUTOMATIQUE').length;
    expect(toasts).toBeGreaterThanOrEqual(1); expect(toasts).toBeLessThanOrEqual(2);
    const alice = ranking.find(r => r.name === 'Alice'), bob = ranking.find(r => r.name === 'Bob');
    expect(alice.finished).toBe(true);                                  // the AI brought the kart home
    expect(alice.afk).toBe(true); expect(alice.afkS).toBeGreaterThan(30);
    expect(alice.isAI).toBe(false);                                     // still her place on the grid
    expect(bob).toMatchObject({ afk: false, afkS: 0 });                 // a driver who left is not "away"
    expect(ranking.filter(r => r.isAI).every(r => r.afk === false && r.afkS === 0)).toBe(true);
  }, 90_000);

  it('gives the wheel back the moment the driver touches a control', async () => {
    const { room, roster, sent, io } = harness();
    const race = runRace(room, roster, io, { fast: false, hold: 0, idle: 1 });
    const mine = () => sent.filter(([id, m]) => id === 'alice' && m.t === 'snap').map(([, m]) => m);
    try {
      race.input('alice', { seq: 1, c: {} });                           // idle controls, numbered: a client sitting on the grid
      await until(() => mine().some(m => m.afk === 1), 12_000);         // 3.6 s of countdown, which does not count, then one second of race
      const at = mine().find(m => m.afk === 1).s;
      expect(at.st).toBe('race'); expect(at.t).toBeGreaterThan(0.9);
      race.input('alice', { seq: 5000, c: {} });                        // still nothing held: still away
      await new Promise(r => setTimeout(r, 300));
      expect(mine().at(-1).afk).toBe(1);
      race.input('alice', { seq: 5001, c: { left: true } });
      await until(() => mine().at(-1).ack === 5001);
      expect(mine().at(-1).afk).toBeUndefined();
      // and an item press alone wakes it too
      await until(() => mine().at(-1).afk === 1, 5000);
      race.input('alice', { seq: 5002, item: 1, c: {} });
      await until(() => mine().at(-1).afk === undefined && mine().at(-1).ack === 5002);
    } finally { race.stop(); }
  }, 30_000);

  it('never takes the wheel when the idle timeout is off', async () => {
    const { room, roster, sent, io, finished } = harness();
    const race = runRace(room, roster, io, { fast: true, seed: 77, idle: 0 });
    race.input('alice', { seq: 1, c: { throttle: true } });
    race.leave('bob');
    setTimeout(() => race.stop(), 4000);                                // her kart may never finish on its own: a few seconds of it is enough
    await Promise.race([finished, new Promise(r => setTimeout(r, 4200))]);
    const mine = sent.filter(([id, m]) => id === 'alice' && m.t === 'snap').map(([, m]) => m);
    expect(mine.length).toBeGreaterThan(600);
    expect(mine.some(m => m.afk)).toBe(false);
  }, 30_000);
});

// The server builds every kart of a grid in its race worker (DEC-014). Its
// karts are 'headless' there (PLAN R6): the race kart's every part and the
// same userData, each mesh holding a geometry stub instead of vertices, and
// a headless race pilot. The budget (PLAN 4.2) is 5 ms for the six karts,
// drivers included. Timed as the fastest of a few runs, so a busy machine
// does not fail it.
describe('building a grid headless', () => {
  const grid = ['victor', 'patrick', 'capucine', 'martine', 'thierry', 'kevin'].map(id => CHARACTERS.find(c => c.id === id));
  const fastest = (fn, runs = 8) => { let best = Infinity; for (let r = 0; r < runs; r++) { const t = performance.now(); fn(); best = Math.min(best, performance.now() - t); } return best; };

  it('seats a headless pilot in every kart: the driver contract, no geometry', () => {
    for (const def of grid) {
      const d = buildKart(def).userData.driver;
      expect(d.userData).toMatchObject({ lod: 'headless', id: def.id, driver: d });
      let meshes = 0; d.traverse(o => { if (o.isMesh) meshes++; });
      expect(meshes).toBe(0);
    }
  });

  it('builds the six karts, drivers included, in 5 ms at most', () => {
    for (let r = 0; r < 8; r++) for (const def of grid) buildKart(def);   // a race worker's first grids pay the JIT; time the steady cost
    const drivers = fastest(() => { for (const def of grid) buildPilot(def, 'headless'); });
    const karts = fastest(() => { for (const def of grid) buildKart(def); });
    let geometries = 0; for (const def of grid) buildKart(def).traverse(o => { if (o.geometry?.isBufferGeometry) geometries++; });
    expect(geometries).toBe(0);
    expect(drivers).toBeLessThan(1);         // measured 0.1 to 0.2 ms
    expect(karts).toBeLessThanOrEqual(5);    // measured 1.8 to 2.5 ms on a 4-core box at load 10 to 11 (6.7 to 7.7 ms there with the karts' geometry; 25 to 35 with the legacy drivers)
  });
});

