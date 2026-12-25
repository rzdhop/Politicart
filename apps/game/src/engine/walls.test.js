// Walls: one impact per contact, by the share of the speed that goes into
// the wall, then a mild rub; no mini-turbo charged against one.
import { describe, expect, it } from 'vitest';

import { CHARACTERS } from './data.js';
import { drain } from './events.js';
import { resetMachine, transition } from './machine.js';
import { applyKartPrivate, encodeKartPrivate } from './netstate.js';
import { updateKart, WALL_CAP, WALL_CONTACT, WALL_IMPACT } from './physics.js';
import { startField } from './race.js';
import { G, STEP } from './state.js';

const def = id => CHARACTERS.find(c => c.id === id);
const TOP = 42;                                                   // victor's top speed (stats 1.0)
const I = 300;                                                    // a flat, straight stretch of Élysée clear of features on seed 1
/** One human kart (stats 1.0) racing alone on circuit 0, with controls `c`. */
function solo(c = {}) {
  resetMachine('tracks'); G.trackIdx = 0;
  startField([{ def: def('victor'), isAI: false, local: true }], { seed: 1, decor: false });
  transition('race'); G.countdown = 0; drain();
  const k = G.karts[0]; k.ctrl = () => ({ throttle: true, brake: false, left: false, right: false, drift: false, ...c });
  return k;
}
/** Put k half a metre from the right-hand wall at sample I, at top speed, heading `deg` degrees into it. */
function aim(k, deg) {
  const s = G.samples[I], hw = s.hw, a = (deg * Math.PI) / 180;
  k.idx = I; k.pos.x = s.x + s.sx * (hw - 0.5); k.pos.z = s.z + s.sz * (hw - 0.5); k.y = s.y; k.speed = TOP; k.wallT = 0; k.steer = 0;
  k.heading = Math.atan2(s.tx * Math.cos(a) + s.sx * Math.sin(a), s.tz * Math.cos(a) + s.sz * Math.sin(a));
}
/** Step k until it touches the wall (at most a second); returns its speed right after the impact. */
function hit(k) {
  for (let n = 0; n < 60 && !(k.wallT > 0); n++) updateKart(k, STEP);
  expect(k.wallT).toBe(WALL_CONTACT - STEP);                       // set on contact, ticked once by the step's timers
  return k.speed;
}

describe('a wall', () => {
  it('costs a scrape little, a crash at 45 degrees about half, and a head-on crash most of the speed', () => {
    const k = solo(); const kept = {};
    for (const deg of [10, 45, 90]) { aim(k, deg); kept[deg] = hit(k) / TOP; }
    expect(kept[10]).toBeGreaterThan(0.85);
    expect(kept[45]).toBeGreaterThan(0.48); expect(kept[45]).toBeLessThan(0.62);
    expect(kept[90]).toBeLessThan(0.4);
    expect(kept[90]).toBeCloseTo(1 - WALL_IMPACT, 1);
  });

  it('charges the impact once: a kart that keeps rubbing along keeps most of its speed', () => {
    const k = solo(); aim(k, 10); hit(k);
    // two seconds held gently against the wall, a fifth of a radian off the road's direction
    const s = G.samples[I]; let low = Infinity, touching = 0;
    k.ctrl = () => { const q = G.samples[k.idx]; const off = Math.sin(k.heading) * q.sx + Math.cos(k.heading) * q.sz; return { throttle: true, brake: false, left: off > 0.2, right: off < 0.2, drift: false }; };
    for (let n = 0; n < 120; n++) { updateKart(k, STEP); low = Math.min(low, k.speed); if (k.wallT > 0) touching++; }
    expect(touching).toBeGreaterThan(100);                         // it really was on the wall all along
    expect(low).toBeGreaterThan(TOP * (WALL_CAP - 0.04));                        // it used to settle at a quarter of its top speed
    expect(k.speed).toBeLessThanOrEqual(TOP * WALL_CAP + 0.5);     // and the wall still costs something
    expect(s.hw).toBeGreaterThan(0);
  });

  it('charges no mini-turbo: a drift held against it gives nothing on release', () => {
    const k = solo(); aim(k, 10);
    let drift = true;
    k.ctrl = () => ({ throttle: true, brake: false, left: false, right: true, drift });   // steer + is right: into the right-hand wall
    let most = 0;
    for (let n = 0; n < 240; n++) { updateKart(k, STEP); most = Math.max(most, k.drift.charge); }
    expect(most).toBeLessThan(1);                                  // never reaches the first tier (1 s)
    drift = false; k.boost = 0; updateKart(k, STEP);
    expect(k.boost).toBe(0); expect(k.tally.turbos).toBe(0);
  });

  it('still charges a drift on the open road', () => {
    const k = solo(); const s = G.samples[I];
    k.idx = I; k.pos.x = s.x; k.pos.z = s.z; k.y = s.y; k.speed = TOP; k.heading = Math.atan2(s.tx, s.tz);
    k.ctrl = () => ({ throttle: true, brake: false, left: true, right: false, drift: true });
    for (let n = 0; n < 30; n++) updateKart(k, STEP);
    expect(k.drift.active).toBe(true); expect(k.drift.charge).toBeCloseTo(30 * STEP, 6);
  });

  it('travels in the driver\'s private block, so a predicted kart replays the same contact', () => {
    const k = solo(); aim(k, 30); hit(k);
    const me = encodeKartPrivate(k); expect(me.wt).toBeCloseTo(k.wallT, 3);
    const other = { ...k, wallT: 0 }; applyKartPrivate(other, me); expect(other.wallT).toBe(me.wt);
    k.wallT = 0; expect('wt' in encodeKartPrivate(k)).toBe(false);  // at rest it does not travel
    applyKartPrivate(other, encodeKartPrivate(k)); expect(other.wallT).toBe(0);
  });
});
