// Reverse works on any slope: holding the brake stops the kart and backs it
// up, downhill included.
import { describe, expect, it } from 'vitest';

import { CHARACTERS } from './data.js';
import { drain } from './events.js';
import { resetMachine, transition } from './machine.js';
import { BRAKE, REVERSE, SLOPE_PULL, updateKart } from './physics.js';
import { startField } from './race.js';
import { G, STEP } from './state.js';

const def = id => CHARACTERS.find(c => c.id === id);
function solo() {
  resetMachine('tracks'); G.trackIdx = 0;                         // Élysée, where the playtest found it
  startField([{ def: def('victor'), isAI: false, local: true }], { seed: 1, decor: false });
  transition('race'); G.countdown = 0; drain(); G.hazards = [];
  const k = G.karts[0]; k.ctrl = () => ({ throttle: false, brake: true, left: false, right: false, drift: false });
  return k;
}
/** Kart k at rest (or at speed v) in the middle of the road at sample i, facing down it. */
function place(k, i, v = 0) { const s = G.samples[i]; k.idx = i; k.pos.x = s.x; k.pos.z = s.z; k.y = s.y; k.heading = Math.atan2(s.tx, s.tz); k.speed = v; k.steer = 0; k.air = false; }
/** The sample with the steepest slope of the sign asked, clear of ramps, pits and pads. */
function steepest(sign) {
  const N = G.N; const taken = new Set();
  for (const f of [...G.ramps, ...G.pits, ...G.pads]) for (let n = -40; n < (f.len || 3) + 20; n++) taken.add((f.i0 + n + N) % N);
  let best = -1;
  for (let i = 40; i < N - 40; i++) if (!taken.has(i) && sign * G.samples[i].slope > 0 && (best < 0 || sign * G.samples[i].slope > sign * G.samples[best].slope)) best = i;
  return best;
}
const hold = (k, s) => { for (let n = 0; n < Math.round(s * 60); n++) updateKart(k, STEP); };

describe('reverse', () => {
  it('backs up from a standstill on a descent, on a climb and on the flat', () => {
    const k = solo();
    const down = steepest(-1), up = steepest(1);
    expect(G.samples[down].slope).toBeLessThan(-0.01); expect(G.samples[up].slope).toBeGreaterThan(0.01);
    for (const i of [down, up]) {
      // the report's own case: a hair of forward speed left by the slope, the brake held
      place(k, i, 0.0082); hold(k, 1.5);
      expect(k.speed, `slope ${G.samples[i].slope.toFixed(3)}`).toBeLessThan(-5);
      place(k, i, 0); hold(k, 1.5);
      expect(k.speed, `slope ${G.samples[i].slope.toFixed(3)}`).toBeLessThan(-5);
    }
  });

  it('brakes to a stop and carries straight on into reverse, never past 35 % of top speed', () => {
    const k = solo(); const i = steepest(-1);
    place(k, i, 20); let stuck = 0, min = Infinity;
    for (let n = 0; n < 300; n++) { updateKart(k, STEP); if (Math.abs(k.speed) < 0.05) stuck++; min = Math.min(min, k.speed); }
    expect(stuck).toBeLessThanOrEqual(1);                          // through zero, not parked on it
    expect(k.speed).toBeLessThan(-10);
    expect(min).toBeGreaterThanOrEqual(-42 * 0.35 - SLOPE_PULL * 0.5 * STEP);
    // the step that crosses zero spends what is left of it backing up, at the reverse's own rate
    place(k, steepest(1), BRAKE * STEP / 2); const slope = G.samples[k.idx].slope; updateKart(k, STEP);
    expect(k.speed).toBeCloseTo(-(REVERSE * STEP) / 2 - slope * SLOPE_PULL * STEP, 6);
  });

  it('still only slows a kart that lets go of the brake before it stops', () => {
    const k = solo(); place(k, steepest(-1), 30);
    hold(k, 0.3);
    expect(k.speed).toBeGreaterThan(30 - BRAKE * 0.3 - 0.5); expect(k.speed).toBeLessThan(30 - BRAKE * 0.3 + 1);
  });
});

describe('a kart left alone on a slope', () => {
  const idle = k => { k.ctrl = () => ({ throttle: false, brake: false, left: false, right: false, drift: false }); };

  it('stays parked, whichever way it faces', () => {
    const k = solo(); idle(k);
    for (const i of [steepest(1), steepest(-1)]) {
      for (const turned of [0, Math.PI]) {
        place(k, i, 0); k.heading += turned;
        const x = k.pos.x, z = k.pos.z;
        hold(k, 3);
        expect(Math.hypot(k.pos.x - x, k.pos.z - z), `slope ${G.samples[i].slope.toFixed(3)}, turned ${turned ? 'back' : 'forward'}`).toBeLessThan(0.05);
      }
    }
  });

  it('is pulled down the hill when it coasts, facing up it or down it', () => {
    const k = solo(); idle(k);
    const up = steepest(1);
    // facing the lap's way on a climb: the hill takes speed away
    place(k, up, 10); updateKart(k, STEP); const facingUp = k.speed;
    // turned round on the same climb, the kart faces downhill: the hill gives speed
    place(k, up, 10); k.heading += Math.PI; updateKart(k, STEP); const facingDown = k.speed;
    expect(facingDown).toBeGreaterThan(facingUp);
    expect(facingDown - facingUp).toBeCloseTo(2 * G.samples[up].slope * SLOPE_PULL * STEP, 4);
  });
});
