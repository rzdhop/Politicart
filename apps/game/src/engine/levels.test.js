// The solo levels, the slipstream and the rocket start (owner decision D9),
// on a real circuit in node.
import { afterEach, describe, expect, it } from 'vitest';

import { CHARACTERS, DIFFICULTIES, DIFFICULTY, difficultyOf } from './data.js';
import { drain, resolveFor } from './events.js';
import { resetMachine, transition } from './machine.js';
import { applyKartPrivate, encodeKartPrivate } from './netstate.js';
import { BAND_PER_M, DRAFT, ROCKET, launch, updateDraft, updateKart, updateRanks } from './physics.js';
import { simStep, startField } from './race.js';
import { G, STEP } from './state.js';

const ids = ['victor', 'gege', 'maurice', 'capucine', 'hubert', 'lulu'];
const def = id => CHARACTERS.find(c => c.id === id);
/** A grid on circuit 0, slot `human` driven by a person; left at the countdown unless `go`. */
function field({ human = 0, difficulty, go = true } = {}) {
  resetMachine('tracks'); G.trackIdx = 0;
  startField(ids.map((id, i) => ({ def: def(id), isAI: i !== human, local: i === human })), { seed: 1, decor: false, ...(difficulty ? { difficulty } : {}) });
  if (go) { transition('race'); G.countdown = 0; }
  drain(); G.hazards = [];
  return G.karts;
}
function place(k, i, lat = 0, v = 30) { const s = G.samples[i]; k.idx = i; k.pos.x = s.x + s.sx * lat; k.pos.z = s.z + s.sz * lat; k.heading = Math.atan2(s.tx, s.tz); k.speed = v; k.progress = k.lap + i / G.N; }
const heard = k => drain().map(e => resolveFor(e, k)).filter(Boolean);
const rnd = Math.random;
afterEach(() => { Math.random = rnd; });

describe('the solo levels', () => {
  it('are easy, normal and hard, paying 0.8, 1 and 1.3 times the place', () => {
    expect(DIFFICULTIES).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map(d => DIFFICULTY[d].gain)).toEqual([0.8, 1, 1.3]);
    expect(difficultyOf('hard')).toBe(DIFFICULTY.hard);
    for (const junk of [undefined, null, 'insane', 3, '__proto__']) expect(difficultyOf(junk)).toBe(DIFFICULTY.normal);
  });

  it('make the AI faster from one level to the next, and stretch the rubber band further on hard', () => {
    const at = level => { const ks = field({ difficulty: level }); for (const k of ks) { k.skill = 0; place(k, 300); } updateRanks(); return ks[1].aiSpeedMul; };
    const [easy, normal, hard] = DIFFICULTIES.map(at);
    expect(easy).toBeLessThan(normal); expect(normal).toBeLessThan(hard);
    expect(easy).toBeCloseTo(1 + DIFFICULTY.easy.ai, 6); expect(hard).toBeCloseTo(1 + DIFFICULTY.hard.ai, 6);
  });

  it('leave a team race, which names no level, on normal whatever was played before', () => {
    field({ difficulty: 'hard' }); expect(G.difficulty).toBe('hard');
    field(); expect(G.difficulty).toBe('normal');
    field({ difficulty: 'nonsense' }); expect(G.difficulty).toBe('normal');
  });

  it('pull an AI kart by the metres it trails the leading human, the same on any circuit', () => {
    const ks = field({ difficulty: 'normal' }); for (const k of ks) { k.skill = 0; place(k, 600); }
    const [me, ai] = ks, perSample = G.trackLength / G.N;
    place(ai, 600 - Math.round(300 / perSample)); updateRanks();              // 300 m behind the human
    expect(ai.aiSpeedMul - DIFFICULTY.normal.ai).toBeCloseTo(1 + 300 * BAND_PER_M, 2);
    place(ai, 600 + Math.round(300 / perSample)); updateRanks();              // 300 m ahead
    expect(ai.aiSpeedMul - DIFFICULTY.normal.ai).toBeCloseTo(1 - 300 * BAND_PER_M, 2);
    place(ai, 600); place(me, 600 + G.N / 2 | 0); updateRanks();              // half a lap behind: held at the band's top
    expect(ai.aiSpeedMul - DIFFICULTY.normal.ai).toBeCloseTo(DIFFICULTY.normal.band[1], 6);
  });

  it('give an away driver’s kart neither the band’s help nor the level’s speed', () => {
    const ks = field({ difficulty: 'hard' }); for (const k of ks) { k.skill = 0; place(k, 600); }
    const ai = ks[1]; ai.away = true; place(ai, 100); updateRanks();
    expect(ai.aiSpeedMul).toBe(1);
  });
});

describe('the slipstream', () => {
  const pair = () => { const ks = field(); for (const k of ks) place(k, 1200, 0, 0); const [a, b] = ks; place(b, 300, 0, 35); return { a, b }; };
  const behind = (a, b, metres, lat = 0) => place(a, 300 - Math.round(metres / (G.trackLength / G.N)), lat, 35);
  const steps = sec => { for (let n = 0; n < Math.round(sec * 60); n++) updateDraft(STEP); };

  it('fills in DRAFT.fill seconds behind another kart, says so once, and raises the top speed by DRAFT.gain', () => {
    const { a, b } = pair(); behind(a, b, 10);
    steps(DRAFT.fill / 2); expect(a.draft).toBeCloseTo(0.5, 1); expect(heard(a)).toEqual([]);
    steps(DRAFT.fill / 2 + 0.1); expect(a.draft).toBe(1);
    expect(heard(a)).toEqual(['ASPIRATION !']);
    steps(1); expect(heard(a)).toEqual([]);                                    // once per tow
    expect(b.draft).toBe(0);                                                   // the kart in front gets nothing
    const top = k => { k.ctrl = () => ({ throttle: true, brake: false, left: false, right: false, drift: false }); for (let n = 0; n < 400; n++) { const s = G.samples[300]; k.pos.x = s.x; k.pos.z = s.z; k.idx = 300; k.heading = Math.atan2(s.tx, s.tz); updateKart(k, STEP); } return k.speed; };
    a.draft = 1; const towed = top(a); a.draft = 0; const free = top(a);
    expect(towed / free).toBeCloseTo(1 + DRAFT.gain, 2);
  });

  it('empties in DRAFT.fade seconds out of the wake, and can be earned again', () => {
    const { a, b } = pair(); behind(a, b, 10); steps(DRAFT.fill + 0.1); heard(a);
    behind(a, b, 10, 6);                                                       // pulled out to pass
    steps(DRAFT.fade + 0.1); expect(a.draft).toBe(0);
    behind(a, b, 10); steps(DRAFT.fill + 0.1);
    expect(heard(a)).toEqual(['ASPIRATION !']);
  });

  it.each([
    ['too close', 1, 0], ['too far', DRAFT.max + 6, 0], ['beside the wake', 10, DRAFT.side + 1.5],
  ])('gives nothing %s', (_name, metres, lat) => {
    const { a, b } = pair(); behind(a, b, metres, lat); steps(2);
    expect(a.draft).toBe(0);
  });

  it('gives nothing behind a slow kart, to a stunned kart, or to one facing the other way', () => {
    const { a, b } = pair(); behind(a, b, 10);
    b.speed = 5; steps(2); expect(a.draft).toBe(0);
    b.speed = 35; a.stun = 1; steps(2); expect(a.draft).toBe(0);
    a.stun = 0; b.heading += Math.PI; steps(2); expect(a.draft).toBe(0);
  });

  it('travels to the player’s own kart in the private block', () => {
    const { a } = pair(); a.draft = 0.5;
    const me = encodeKartPrivate(a); a.draft = 0; applyKartPrivate(a, me);
    expect(a.draft).toBe(0.5);
    a.draft = 0; expect(encodeKartPrivate(a).df).toBeUndefined();
  });
});

describe('the rocket start', () => {
  /** Run the countdown with the throttle going down `at` seconds before the start (null: never), then return the human's kart. */
  function start(at, { release = null } = {}) {
    const ks = field({ go: false }); const k = ks[0];
    Math.random = () => 0.999;                                                 // no AI rocket start
    const c = { throttle: false, brake: false, left: false, right: false, drift: false }; k.ctrl = () => c;
    while (G.state === 'countdown') {
      c.throttle = at !== null && G.countdown <= at && !(release !== null && G.countdown <= release);
      simStep(STEP);
    }
    return k;
  }

  it('boosts a driver who presses during the last ROCKET.window seconds and holds', () => {
    const k = start(0.6);
    expect(k.boost).toBeGreaterThan(ROCKET.boost - 0.05); expect(k.boostPower).toBe(ROCKET.power);
    expect(heard(k)).toContain('DÉPART CANON !');
  });

  it('gives nothing to a driver who held the throttle from the start, and tells them how', () => {
    const k = start(3.6);
    expect(k.boost).toBe(0);
    const said = heard(k); expect(said).not.toContain('DÉPART CANON !');
    expect(said.some(t => t.startsWith('Départ canon'))).toBe(true);
  });

  it('gives nothing to a driver who let go before the start, or who never pressed', () => {
    expect(start(0.8, { release: 0.3 }).boost).toBe(0);
    expect(start(null).boost).toBe(0);
  });

  it('forgives an early press that was let go: pressing again in the window counts', () => {
    const ks = field({ go: false }); const k = ks[0]; Math.random = () => 0.999;
    const c = { throttle: false, brake: false, left: false, right: false, drift: false }; k.ctrl = () => c;
    while (G.state === 'countdown') { c.throttle = G.countdown > 2.5 || G.countdown <= 0.5; simStep(STEP); }
    expect(k.boost).toBeGreaterThan(0.9);
  });

  it('gives each AI kart one by its level’s odds', () => {
    for (const [level, draw, expected] of [['hard', 0.5, true], ['normal', 0.5, false], ['easy', 0.05, true]]) {
      const ks = field({ difficulty: level }); const ai = ks[1]; ai.boost = 0;
      Math.random = () => draw; launch(ai);
      expect(ai.boost > 0, level).toBe(expected);
    }
  });

  it('holds every kart on the grid until the start, whatever is pressed', () => {
    const ks = field({ go: false }); const k = ks[0]; const x = k.pos.x, z = k.pos.z;
    k.ctrl = () => ({ throttle: true, brake: false, left: false, right: false, drift: false });
    for (let n = 0; n < 60; n++) simStep(STEP);
    expect(G.state).toBe('countdown'); expect(Math.hypot(k.pos.x - x, k.pos.z - z)).toBeLessThan(0.01);
  });
});
