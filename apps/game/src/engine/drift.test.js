// The drift (owner decision D7): counter-steer holds the kart straight,
// steering in turns it tighter than a plain turn, and the mini-turbos come
// at DRIFT.mini and DRIFT.super seconds.
import { describe, expect, it } from 'vitest';

import { CHARACTERS } from './data.js';
import { drain, resolveFor } from './events.js';
import { resetMachine, transition } from './machine.js';
import { updateKart } from './physics.js';
import { startField } from './race.js';
import { DRIFT, G, STEP } from './state.js';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
/** One human kart at speed on the first long straight, no hazards, its controls in `c`. */
function solo() {
  resetMachine('tracks'); G.trackIdx = 0;
  startField([{ def: CHARACTERS[0], isAI: false, local: true }], { seed: 1, decor: false });
  transition('race'); G.countdown = 0; drain(); G.hazards = [];
  const k = G.karts[0], c = { throttle: true, brake: false, left: false, right: false, drift: false };
  k.ctrl = () => c;
  const s = G.samples[k.idx]; k.pos.x = s.x; k.pos.z = s.z; k.heading = Math.atan2(s.tx, s.tz); k.speed = 40; k.steer = 0;
  return { k, c };
}
const run = (k, sec) => { for (let n = 0; n < Math.round(sec * 60); n++) updateKart(k, STEP); };
/** Radians turned over `sec` seconds with these controls held, from a fresh kart. */
function turned(controls, sec = 0.2) {
  const { k, c } = solo(); Object.assign(c, controls);
  run(k, 0.1); const h = k.heading; run(k, sec);
  return { k, by: Math.abs(wrap(k.heading - h)) };
}

describe('drift', () => {
  it('goes nearly straight under full counter-steer: a drift can be held through any bend', () => {
    const { k, c } = solo(); Object.assign(c, { right: true, drift: true });
    run(k, 0.1); expect(k.drift.active).toBe(true); expect(k.drift.dir).toBe(1);
    c.right = false; c.left = true; run(k, 0.4);                  // the smoothed steering has settled on the other side
    const h = k.heading; run(k, 0.5);
    expect(k.drift.active).toBe(true);
    expect(Math.abs(wrap(k.heading - h))).toBeLessThan(0.05);    // 31 m circles before: 0.7 rad in the same half second
  });

  it('turns tighter steering into the drift than a plain turn does, and wider with the stick centred', () => {
    const plain = turned({ right: true }).by;
    const into = turned({ right: true, drift: true }).by;
    const { k, c } = solo(); Object.assign(c, { right: true, drift: true }); updateKart(k, STEP); c.right = false; run(k, 0.3);
    expect(k.wallT > 0).toBe(false);
    const h = k.heading; run(k, 0.2); const centred = Math.abs(wrap(k.heading - h));
    expect(into).toBeGreaterThan(plain * 1.1);
    expect(centred).toBeLessThan(plain * 0.8);
    expect(centred).toBeGreaterThan(0.1);
  });

  it('slides DRIFT.slip radians outside the nose', () => {
    const { k, c } = solo(); Object.assign(c, { right: true, drift: true }); run(k, 0.2);
    const x = k.pos.x, z = k.pos.z, h = k.heading; updateKart(k, STEP);
    const travel = Math.atan2(k.pos.x - x, k.pos.z - z);
    // the nose turns right (heading falls); the travel lags it on the left, outside the turn
    expect(wrap(travel - k.heading)).toBeCloseTo(DRIFT.slip, 2);
    expect(wrap(travel - h)).toBeGreaterThan(0);
  });

  it.each([
    ['nothing before DRIFT.mini', DRIFT.mini - 0.1, 0, null],
    ['a mini-turbo from DRIFT.mini', DRIFT.mini + 0.1, 0.55, null],
    ['a super mini-turbo from DRIFT.super', DRIFT.super + 0.1, 1.1, 'SUPER MINI-TURBO'],
  ])('earns %s', (_name, sec, boost, toast) => {
    const { k, c } = solo(); Object.assign(c, { right: true, drift: true });
    updateKart(k, STEP); c.right = false; c.left = true;          // counter-steered: stays on the straight, off the walls
    run(k, sec); expect(k.drift.charge).toBeGreaterThan(sec - 0.05);
    drain(); c.drift = false; updateKart(k, STEP);
    expect(k.drift.active).toBe(false);
    if (boost) expect(k.boost).toBeCloseTo(boost, 1); else expect(k.boost).toBe(0);
    const said = drain().map(e => resolveFor(e, k)).filter(Boolean);
    if (toast) expect(said).toContain(toast); else expect(said).not.toContain('SUPER MINI-TURBO');
  });
});
