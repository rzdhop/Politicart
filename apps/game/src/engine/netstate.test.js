import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildHazard, buildProjectileMesh, useItem } from './items.js';
import { resetMachine } from './machine.js';
import { CY_EVERY, KEY_EVERY, TELEPORT_D, applyKart, applyKartDiscrete, applyKartMotion, applyKartPrivate, applyKartStatus, bracket, decodeVfx, encodeKart, encodeKartPrivate, encodeSnapshot, encodeStatus, encodeVfx, extrapolateKart, fillSnapshot, lerpKart, markTeleports, thinSnapshot } from './netstate.js';
import { simStep, startRace } from './race.js';
import { mulberry32 } from './seed.js';
import { DRIFT, G } from './state.js';

const blank = () => ({ pos: { x: 0, z: 0 }, drift: { active: false, dir: 0, charge: 0 } });
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

describe('snapshots of a live race', () => {
  beforeEach(() => { resetMachine('tracks'); G.charIdx = 0; G.trackIdx = 1; startRace({ seed: 8 }); for (let n = 0; n < 8 * 60; n++) simStep(1 / 60); });

  it('survive JSON and rebuild every kart field the client draws or shows, to the quantum (DEC-052)', () => {
    const snap = JSON.parse(JSON.stringify(encodeSnapshot(G, 480)));
    expect(snap.tk).toBe(480);
    expect(snap.st).toBe('race');
    expect(snap.k).toHaveLength(6);
    expect(snap.b).toMatch(/^[01]+$/);
    expect(snap.b).toHaveLength(G.itemBoxes.length);
    expect(snap.c).toHaveLength(G.crossings.length);
    G.karts.forEach((k, i) => {
      const me = JSON.parse(JSON.stringify(encodeKartPrivate(k)));
      const copy = blank(); applyKart(copy, snap.k[i], me);
      expect(Math.abs(copy.pos.x - k.pos.x)).toBeLessThanOrEqual(5e-4);          // millimetres
      expect(Math.abs(copy.pos.z - k.pos.z)).toBeLessThanOrEqual(5e-4);
      expect(Math.abs(copy.y - k.y)).toBeLessThanOrEqual(5e-4);
      expect(Math.abs(wrap(copy.heading - k.heading))).toBeLessThanOrEqual(5e-5);  // 1e-4 rad, the same a turn round
      expect(Math.abs(copy.speed - k.speed)).toBeLessThanOrEqual(5e-3);
      expect(Math.abs(copy.steer - k.steer)).toBeLessThanOrEqual(5e-5);
      expect(copy.idx).toBe(k.idx);
      expect(copy.rank).toBe(k.rank);
      expect(copy.lap).toBe(k.lap);
      expect(copy.item).toBe(k.item);
      expect(copy.drift.active).toBe(k.drift.active);
      expect(Math.abs(copy.drift.charge - k.drift.charge)).toBeLessThanOrEqual(5e-3);
      expect(Math.abs(copy.powerCd - k.powerCd)).toBeLessThanOrEqual(5e-3);
      expect(copy.bestLap).toBe(Number.isFinite(k.bestLap) ? Math.round(k.bestLap * 1000) / 1000 : Infinity);   // Infinity stayed home and came back
    });
  });

  it('send the HUD-only fields to their owner alone, and leave resting values out', () => {
    const k = G.karts[5]; k.item = 'turbo'; k.bestLap = 31.2;
    const pub = encodeKart(k);
    for (const key of ['it', 'ir', 'pc', 'bl', 'ft', 'lap', 'pr']) expect(pub, key).not.toHaveProperty(key);
    expect(encodeKartPrivate(k)).toMatchObject({ it: 'turbo', bl: 31.2, lap: k.lap });
    const still = encodeKart({ ...blank(), heading: 0, speed: 0, y: 0, idx: 3, rank: 1, bumpPower: 1, bumpSide: 1 });
    expect(Object.keys(still).sort()).toEqual(['h', 'idx', 'rk', 's', 'x', 'y', 'z']);
    const copy = { ...blank(), air: true, stun: 2, bumpPower: 3 }; applyKartMotion(copy, still);
    expect(copy).toMatchObject({ air: false, stun: 0, boost: 0, bumpPower: 1, bumpSide: 1, vy: 0, steer: 0, shield: 0 });
  });

  it('carry in the private block every hidden field a replay of the kart needs, and bring it back', () => {
    const k = G.karts[5];
    Object.assign(k, { pitGrace: 1.25, padGrace: 0.5, hazardGrace: 0.75, kx: 2.5, kz: -1.5, slowed: 1.1, confused: 0.4, slip: 0.3, rabot: 2, capped: 3, relance: 2, relanceTimer: 0.6, boostPower: 1.5, maxLap: 1, rampPrev: G.ramps[0] });
    const me = JSON.parse(JSON.stringify(encodeKartPrivate(k)));
    expect(me.rp).toBe(0);                                       // the ramp it is on travels as its index
    const copy = blank(); applyKartPrivate(copy, me);
    expect(copy).toMatchObject({ pitGrace: 1.25, padGrace: 0.5, hazardGrace: 0.75, kx: 2.5, kz: -1.5, slowed: 1.1, confused: 0.4, slip: 0.3, rabot: 2, capped: 3, relance: 2, relanceTimer: 0.6, boostPower: 1.5, maxLap: 1 });
    expect(copy.rampPrev).toBe(G.ramps[0]);
    k.rampPrev = null; expect(encodeKartPrivate(k)).not.toHaveProperty('rp');
  });

  it("split a kart's motion from the server's word on it: rank, finish, god, item, lap", () => {
    const k = G.karts[5]; k.item = 'helico'; k.itemRolling = 0; k.finished = false;
    const s = encodeKart(k), me = encodeKartPrivate(k);
    const copy = { ...blank(), rank: 9, item: null, lap: 7 };
    applyKartMotion(copy, s);
    expect(copy.rank).toBe(9); expect(copy.item).toBeNull();        // motion alone leaves the discrete state be
    applyKartDiscrete(copy, s, me);
    expect(copy.rank).toBe(k.rank); expect(copy.item).toBe('helico'); expect(copy.lap).toBe(k.lap);
  });

  it('weigh about a kilobyte and a half for a six-kart field, a third of what they were', () => {
    // The race is seeded but item rolls still draw on Math.random, which made the mean swing
    // from about 1.5 to 1.9 kB run to run (over the bound about one run in four): the same dice
    // every time, so the bound measures the encoding (a few dozen bytes still move with the ids the setup leaves).
    const random = vi.spyOn(Math, 'random').mockImplementation(mulberry32(8));
    try {
      resetMachine('tracks'); G.charIdx = 0; G.trackIdx = 1; startRace({ seed: 8 }); for (let n = 0; n < 8 * 60; n++) simStep(1 / 60);
      const sizes = [];
      for (let n = 0; n < 20 * 60; n++) { simStep(1 / 60); if (n % 3 === 0) sizes.push(JSON.stringify(encodeSnapshot(G, n)).length + JSON.stringify(encodeKartPrivate(G.player)).length); }
      const mean = sizes.reduce((a, b) => a + b, 0) / sizes.length;
      // Measured 1.40 to 1.65 kB with the owner's block on the five circuits (4.1 to 4.5 kB before). The bound moves with the race
      // these dice draw, not only with the encoding: when the walls and the chicanes changed, the same dice drew another race
      // (1.72 kB here; over eight dice the mean went from 1.665 to 1.685 kB, each between 1.59 and 1.83 before and after).
      expect(mean).toBeLessThan(1800);
    } finally { random.mockRestore(); }
  });

  it('carry the race’s lap count and which karts are gods (DEC-031)', () => {
    G.laps = 5; G.karts[2].god = true;
    const snap = JSON.parse(JSON.stringify(encodeSnapshot(G, 480)));
    expect(snap.lp).toBe(5);
    const copy = blank(); applyKart(copy, snap.k[2]); expect(copy.god).toBe(true);
    applyKart(copy, snap.k[1]); expect(copy.god).toBe(false);
  });

  it('name hazards and projectiles by id, the circuit\'s static obstacles by their id alone (DEC-049), each other with its height', () => {
    const first = encodeSnapshot(G, 0);
    expect(first.hs.length).toBeGreaterThan(0);
    expect(first.hs).toEqual(G.hazards.filter(h => h.type === 'obstacle').map(h => h.id));
    expect(first.h.some(h => h.ty === 'obstacle')).toBe(false);
    const k = G.karts[0];
    k.item = 'greve'; k.itemRolling = 0; useItem(k);
    k.item = 'motion'; useItem(k);
    const snap = encodeSnapshot(G, 1);
    expect(snap.h.at(-1)).toMatchObject({ ty: 'barricade' });
    expect(snap.p.at(-1)).toMatchObject({ ty: 'motion' });
    expect(snap.h.at(-1).id).not.toBe(snap.p.at(-1).id);
    const ids = [...snap.hs, ...snap.h.map(h => h.id)];
    expect(ids.every(Number.isInteger)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    for (const h of snap.h) expect(Number.isFinite(h.y ?? 0)).toBe(true);
    expect(JSON.parse(JSON.stringify(snap)).h).toEqual(snap.h);
  });
});

describe('mesh builders', () => {
  it('build every hazard and projectile type without placing it', () => {
    for (const t of ['barricade', 'fakebox', 'lisier', 'lacrymo', 'rondpoint', 'chatons', 'obstacle']) {
      const h = buildHazard(t);
      expect(h.g.children.length).toBeGreaterThan(0);
      expect(h.r).toBeGreaterThan(0);
    }
    for (const t of ['dossier', 'bravm', 'motion']) expect(buildProjectileMesh(t).children.length).toBeGreaterThan(0);
  });
});

describe('interpolation', () => {
  const a = { ...encodeKart({ ...blank(), heading: 3.1, speed: 10, steer: 0, y: 0, vy: 0, item: null, itemRolling: 0, powerCd: 4, lap: 0, idx: 0, progress: 0, rank: 2, finished: false, finishTime: 0, bestLap: Infinity, fly: 0, invincible: 0, stun: 0, phantom: 0, boost: 0 }) };
  const b = { ...a, x: 10, z: -4, h: -3.1, s: 20, rk: 1, it: 'turbo' };

  it('blends positions and takes discrete fields from the newer snapshot', () => {
    const m = lerpKart(a, b, 0.5);
    expect(m.x).toBe(5);
    expect(m.z).toBe(-2);
    expect(m.s).toBe(15);
    expect(m.rk).toBe(1);
    expect(m.it).toBe('turbo');
  });

  it('turns the short way round across the -pi/pi seam', () => {
    const m = lerpKart(a, b, 0.5);
    expect(Math.abs(Math.abs(m.h) - Math.PI)).toBeLessThan(0.05);
  });

  it('brackets a render tick, clamps before the buffer and runs at most 100 ms past it', () => {
    const buf = [{ tk: 3 }, { tk: 6 }, { tk: 9 }];
    expect(bracket(buf, 7.5)).toMatchObject({ a: buf[1], b: buf[2], f: 0.5, ex: 0 });
    expect(bracket(buf, 1)).toMatchObject({ a: buf[0], b: buf[0], f: 0, ex: 0 });
    expect(bracket(buf, 12)).toMatchObject({ a: buf[2], b: buf[2], f: 0 });
    expect(bracket(buf, 12).ex).toBeCloseTo(3 / 60, 9);
    expect(bracket(buf, 20).ex).toBeCloseTo(0.1, 9);              // six ticks, then the karts wait
    expect(bracket([], 1)).toBeNull();
  });

  it("carries a kart on at its speed and heading, its drift's slide included", () => {
    const k = { x: 0, z: 0, h: 0, s: 20 };
    expect(extrapolateKart(k, 0.1)).toMatchObject({ x: 0, z: 2 });
    const d = extrapolateKart({ ...k, h: Math.PI / 2, da: 1, dd: 1 }, 0.1);
    expect(d.x).toBeCloseTo(2 * Math.sin(Math.PI / 2 + DRIFT.slip), 9);
  });

  it('does not drag a teleported kart across the map: a changed tp takes the newer snapshot whole', () => {
    const m = lerpKart({ ...a, tp: 1 }, { ...b, tp: 2 }, 0.5);
    expect(m.x).toBe(10); expect(m.z).toBe(-4);
  });

  it('counts a teleport on a kart that moved farther in a tick than a kart can drive', () => {
    const karts = [{ pos: { x: 0, z: 0 } }, { pos: { x: 50, z: 0 } }]; const last = [];
    markTeleports(karts, last);                                    // first call: positions noted, nothing counted
    expect(karts.map(k => k.tp ?? 0)).toEqual([0, 0]);
    karts[0].pos.x += 2; karts[1].pos.x += TELEPORT_D + 1;          // a fast kart, and an Amendement swap
    markTeleports(karts, last);
    expect(karts.map(k => k.tp ?? 0)).toEqual([0, 1]);
    expect(encodeKart({ ...blank(), ...karts[1], heading: 0, speed: 0, y: 0, idx: 0, rank: 0 }).tp).toBe(1);
  });
});

// The statuses every screen draws an aura for (DEC-053): they travel with the kart, only while they run.
describe('statuses and effects on the wire (DEC-053)', () => {
  const kart = over => ({ ...blank(), heading: 0, speed: 0, steer: 0, vy: 0, y: 0, air: false, trick: false, fly: 0, invincible: 0, stun: 0, phantom: 0, boost: 0, item: null, itemRolling: 0, powerCd: 0, lap: 0, idx: 0, progress: 0, rank: 0, finished: false, finishTime: 0, bestLap: Infinity, ...over });

  it('carry slowed, confused, capped, rabot, slip and the relance under their short keys, and nothing when off', () => {
    expect(encodeStatus(kart({}))).toEqual({});
    const on = kart({ slowed: 1.2345, confused: 0.5, capped: 3, rabot: 4, slip: 0.4, relance: 2 });
    expect(encodeStatus(on)).toEqual({ sl: 1.23, co: 0.5, ca: 3, ra: 4, sp: 0.4, rl: 2 });
    const snap = JSON.parse(JSON.stringify(encodeKart(on)));
    expect(snap).toMatchObject({ sl: 1.23, co: 0.5, ca: 3, ra: 4, sp: 0.4, rl: 2 });
    const copy = blank(); applyKart(copy, snap);
    expect(copy).toMatchObject({ slowed: 1.23, confused: 0.5, capped: 3, rabot: 4, slip: 0.4, relance: 2 });
  });

  it('turn a status off on the client when it stops travelling', () => {
    const copy = { ...blank(), slowed: 2, capped: 1, relance: 3 };
    applyKartStatus(copy, {});
    expect(copy).toMatchObject({ slowed: 0, confused: 0, capped: 0, rabot: 0, slip: 0, relance: 0 });
  });

  it('come from the newer snapshot when blended', () => {
    const a = encodeKart(kart({ slowed: 2 })), b = encodeKart(kart({ capped: 1 }));
    const mid = lerpKart(a, b, 0.5);
    expect(mid.ca).toBe(1); expect(mid.sl).toBeUndefined();
  });

  it('encode an effect event as a short array that decodes back', () => {
    const e = { ty: 'impact', x: 1.5, y: 0.2, z: -3, k: 2, c: 0xc8102e };
    expect(encodeVfx(e)).toEqual(['impact', 1.5, 0.2, -3, 2, 0xc8102e]);
    expect(decodeVfx(JSON.parse(JSON.stringify(encodeVfx(e))))).toEqual(e);
    expect(decodeVfx(encodeVfx({ ty: 'swath', x: 0, y: 0, z: 0, k: 0, d: 1.5, r: 60 }))).toEqual({ ty: 'swath', x: 0, y: 0, z: 0, k: 0, d: 1.5, r: 60 });
  });

  it('keep a live race\'s snapshot small: the statuses add bytes only to the karts that carry one', () => {
    resetMachine('tracks'); G.trackIdx = 0; startRace({ seed: 3 }); for (let n = 0; n < 60; n++) simStep(1 / 60);
    for (const k of G.karts) { k.slowed = 0; k.confused = 0; k.capped = 0; k.rabot = 0; k.slip = 0; k.relance = 0; }
    const plain = JSON.stringify(encodeSnapshot(G, 60)).length;
    G.karts[1].slowed = 2.5;
    expect(JSON.stringify(encodeSnapshot(G, 60)).length - plain).toBeLessThanOrEqual(10);
  });
});

describe('thinned snapshots', () => {
  beforeEach(() => { resetMachine('tracks'); G.charIdx = 0; G.trackIdx = 0; startRace({ seed: 3 }); });
  const STEP = 1 / 60;
  /** Step the race, thin each snapshot as the server does, send it through JSON, fill it as the client does. */
  function run(seconds, drop = () => false) {
    const memo = {}, held = {}, out = [];
    for (let tick = 1; tick <= seconds * 60; tick++) {
      simStep(STEP);
      if (tick % 2) continue;
      const whole = JSON.parse(JSON.stringify(encodeSnapshot(G, tick)));
      const sent = JSON.parse(JSON.stringify(thinSnapshot(memo, encodeSnapshot(G, tick))));
      if (drop(out.length)) { out.push(null); continue; }
      const bytes = JSON.stringify(sent).length, ok = fillSnapshot(held, sent);
      out.push({ whole, got: sent, ok, bytes, full: JSON.stringify(whole).length });
    }
    return out;
  }

  it('gives the client back every held field exactly, and sends less than half the bytes', () => {
    const out = run(20);
    for (const { whole, got, ok } of out) {
      expect(ok).toBe(true);
      for (const f of ['h', 'hs', 'b', 'cn', 'st', 'lp', 'k', 'p', 'c']) expect(got[f]).toEqual(whole[f]);
      expect(got.cy).toHaveLength(whole.cy.length);
    }
    const sent = out.reduce((n, o) => n + o.bytes, 0), full = out.reduce((n, o) => n + o.full, 0);
    expect(sent / full).toBeLessThan(0.62);
  });

  it('draws the riders one beat late, gliding between the two last positions received', () => {
    const out = run(10);
    if (!out[0].whole.cy.length) return;                       // a circuit with no riders
    for (let i = 2 * CY_EVERY; i < out.length; i++) {
      // what the client shows at snapshot i lies between the riders' true places one and two beats earlier
      const shown = out[i].got.cy[0], late = out[i - CY_EVERY].whole.cy[0], later = out[i - 2 * CY_EVERY + (i % CY_EVERY)]?.whole.cy[0] ?? late;
      const d = Math.hypot(shown[0] - late[0], shown[1] - late[1]), span = Math.hypot(later[0] - late[0], later[1] - late[1]);
      expect(d).toBeLessThanOrEqual(span + 3);                 // never further from the truth than a beat's travel (plus a fall's jump)
    }
    // and it never jumps: at most a beat's travel between two snapshots shown
    for (let i = 1; i < out.length; i++) { const a = out[i - 1].got.cy[0], b = out[i].got.cy[0]; expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThan(2); }
  });

  it('heals within a second when snapshots are lost, and waits for a whole one at the start', () => {
    const out = run(6, n => n < 7 || (n > 60 && n < 75));    // the first seven never arrive, then fourteen in a row
    const first = out.findIndex(o => o && o.ok);
    expect(first).toBe(KEY_EVERY);                             // nothing can be completed before the next whole snapshot
    for (let i = 7; i < first; i++) expect(out[i].ok).toBe(false);
    for (let i = 75 + KEY_EVERY; i < out.length; i++) for (const f of ['h', 'hs', 'b', 'cn']) expect(out[i].got[f]).toEqual(out[i].whole[f]);
  });
});
