// The race runs on a fixed 60 Hz step whatever the screen's rate: the solo
// clock (race.js advanceRace, stepRace), the ballot boxes' return, and the
// shared accumulator the networked race runs on too (state.js takeSteps).
import { describe, expect, it } from 'vitest';

import { CHARACTERS } from './data.js';
import { drain } from './events.js';
import { BOX_RESPAWN, pickupItems } from './items.js';
import { resetMachine } from './machine.js';
import { advanceRace, startField, stepRace } from './race.js';
import { G, MAX_STEPS, STEP, takeSteps } from './state.js';

const def = id => CHARACTERS.find(c => c.id === id);
/** A solo grid on circuit 0, one human, on the countdown. */
function solo() {
  resetMachine('tracks'); G.trackIdx = 0;
  startField([{ def: def('victor'), isAI: false, local: true }], { seed: 1, decor: false });
  drain();
  return G.karts[0];
}
/** How many steps `frames` frames of 1/hz seconds take, and the most in one frame. */
function count(hz, frames) {
  let acc = 0, total = 0, most = 0;
  for (let n = 0; n < frames; n++) { const r = takeSteps(acc, 1 / hz); acc = r.acc; total += r.steps; most = Math.max(most, r.steps); }
  return { total, most };
}

describe('the fixed-step clock', () => {
  it('runs sixty steps a second at any refresh rate', () => {
    for (const hz of [30, 50, 59.94, 60, 61.9, 75, 90, 120, 144, 165, 240]) {
      const { total } = count(hz, Math.round(hz * 10));          // ten seconds of frames
      expect(Math.abs(total - 600), `${hz} Hz`).toBeLessThanOrEqual(1);
    }
  });

  it('steps once a frame at 60 Hz, twice at 30, and never more than MAX_STEPS', () => {
    expect(count(60, 600)).toEqual({ total: 600, most: 1 });
    expect(count(30, 300)).toEqual({ total: 600, most: 2 });
    expect(takeSteps(0, 1).steps).toBe(MAX_STEPS);
    expect(takeSteps(0, 1).acc).toBeLessThanOrEqual(STEP);       // the backlog is dropped, not owed
  });
});

describe('a solo race at any refresh rate', () => {
  /** Drive the same controls, recorded per race tick, through frames of 1/hz seconds for `seconds`; the kart's state at the end. */
  function drive(hz, seconds) {
    const k = solo(); let tick = 0;
    G.animated.push(() => { tick++; });
    // throttle from the green light, a weave left and right, a drift now and then
    k.ctrl = () => ({ throttle: true, brake: false, left: (tick >> 5) % 4 === 1, right: (tick >> 5) % 4 === 3, drift: (tick >> 6) % 5 === 4 });
    let frames = 0;
    while (tick < seconds * 60 && frames++ < 1e5) { advanceRace(1 / hz); drain(); }
    while (tick < seconds * 60) { advanceRace(STEP); drain(); }
    return { tick, x: k.pos.x, z: k.pos.z, h: k.heading, s: k.speed, t: G.time, idx: k.idx };
  }

  it('is the same race, to the bit, at 30, 60, 144 and 240 Hz', () => {
    const ref = drive(60, 14);
    expect(ref.t).toBeGreaterThan(9);                             // well into the race, past the countdown
    expect(ref.idx).toBeGreaterThan(40);
    for (const hz of [30, 144, 240]) expect(drive(hz, 14), `${hz} Hz`).toEqual(ref);
  }, 120_000);

  it('draws each kart between its last two steps and leaves the simulation where it was', () => {
    const k = solo(); k.ctrl = () => ({ throttle: true, brake: false, left: false, right: false, drift: false });
    for (let n = 0; n < 60 * 6; n++) advanceRace(STEP);          // off the grid, at speed
    expect(k.speed).toBeGreaterThan(20);
    let between = 0;
    for (let n = 0; n < 48; n++) {                                // 144 Hz: most frames fall between two steps
      stepRace(1 / 144);
      const w = k.was, m = k.mesh.position;
      const span = Math.hypot(k.pos.x - w.x, k.pos.z - w.z), a = Math.hypot(m.x - w.x, m.z - w.z), b = Math.hypot(k.pos.x - m.x, k.pos.z - m.z);
      expect(a + b).toBeCloseTo(span, 6);                         // on the segment from the step before to the last one
      if (a > 1e-6 && b > 1e-6) between++;
    }
    expect(between).toBeGreaterThan(20);
    // and the frames changed nothing a pure simulation of as many steps would not have
    const at = { x: k.pos.x, z: k.pos.z, h: k.heading, t: G.time };
    const k2 = solo(); k2.ctrl = k.ctrl;
    for (let n = 0; n < 60 * 6 + 20; n++) advanceRace(STEP);
    expect({ x: k2.pos.x, z: k2.pos.z, h: k2.heading, t: G.time }).toEqual(at);
  }, 120_000);
});

describe('a ballot box', () => {
  it('comes back after BOX_RESPAWN seconds whatever the step', () => {
    for (const hz of [30, 60, 144]) {
      solo(); const b = G.itemBoxes[0];
      b.active = false; b.timer = BOX_RESPAWN; b.mesh.visible = false;
      let t = 0; while (!b.active && t < 10) { pickupItems(1 / hz); t += 1 / hz; }
      expect(t, `${hz} Hz`).toBeGreaterThan(BOX_RESPAWN - 0.05); expect(t, `${hz} Hz`).toBeLessThan(BOX_RESPAWN + 0.05);
    }
  });
});
