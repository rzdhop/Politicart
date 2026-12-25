// A kart keeps one shape all race long: no key appears after it is made, and
// every number is a floating-point field from the start (util.js doubles).
// A kart that gains a key or whose field changes kind mid-race makes V8 throw
// away and recompile the physics: a quarter of a race thread's CPU on the server.
import { describe, expect, it } from 'vitest';

import { resetMachine } from './machine.js';
import { simStep, startRace } from './race.js';
import { drain } from './events.js';
import { G } from './state.js';
import { doubles } from './util.js';

const STEP = 1 / 60;

describe('the shape of what a race steps', () => {
  it('adds no key to a kart, a coin, a box or a cyclist in 90 s of racing, on any circuit', () => {
    for (let i = 0; i < 5; i++) {
      resetMachine('tracks'); G.charIdx = 0; G.trackIdx = i;
      startRace({ seed: 40 + i });
      const sets = { karts: G.karts, coins: G.coins || [], boxes: G.itemBoxes || [], cyclists: G.cyclists || [] };
      const before = Object.fromEntries(Object.entries(sets).map(([name, list]) => [name, list.map(o => Object.keys(o).join())]));
      for (let n = 0; n < 90 * 60; n++) { simStep(STEP); drain(); }
      for (const [name, list] of Object.entries(sets)) expect(list.map(o => Object.keys(o).join()), name + ' on circuit ' + i).toEqual(before[name]);
    }
  }, 240000);

  it('doubles() leaves every value as it was', () => {
    const o = { a: 0, b: 3, c: -2.5, d: Infinity, e: NaN, f: 'x', g: null, h: false };
    expect(doubles({ ...o })).toEqual(o);
  });
});
