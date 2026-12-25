// A wet road grips a little less (owner decision D14): the kart turns a few
// per cent less and a drift slides a little wider, by the road's wetness,
// which the simulation step reads from the race's weather.
import { afterEach, describe, expect, it } from 'vitest';

import { CHARACTERS } from './data.js';
import { drain } from './events.js';
import { resetMachine, transition } from './machine.js';
import { updateKart } from './physics.js';
import { simStep, startField } from './race.js';
import { G, STEP } from './state.js';
import { WET_IN_S, WET_SLIDE, WET_TURN, weatherAt } from './weather.js';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
function solo() {
  resetMachine('tracks'); G.trackIdx = 0;
  startField([{ def: CHARACTERS[0], isAI: false, local: true }], { seed: 1, decor: false });
  transition('race'); G.countdown = 0; drain(); G.hazards = [];
  const k = G.karts[0], c = { throttle: true, brake: false, left: false, right: false, drift: false };
  k.ctrl = () => c;
  const s = G.samples[k.idx]; k.pos.x = s.x; k.pos.z = s.z; k.heading = Math.atan2(s.tx, s.tz); k.speed = 40; k.steer = 0;
  return { k, c };
}
/** Radians turned in 0.3 s of a held turn, and metres moved sideways of the heading in a drift, at wetness `wet`. */
function measure(wet, controls) {
  const { k, c } = solo(); G.wet = wet; Object.assign(c, controls);
  for (let n = 0; n < 6; n++) updateKart(k, STEP);
  const h = k.heading; for (let n = 0; n < 18; n++) updateKart(k, STEP);
  return Math.abs(wrap(k.heading - h));
}
afterEach(() => { G.wet = 0; });

describe('a wet road', () => {
  it('takes a few per cent off the turn at its wettest, and nothing when dry', () => {
    const dry = measure(0, { right: true }), half = measure(0.5, { right: true }), wet = measure(1, { right: true });
    expect(wet).toBeLessThan(dry); expect(half).toBeLessThan(dry); expect(half).toBeGreaterThan(wet);
    expect(wet / dry).toBeGreaterThan(1 - WET_TURN - 0.02);              // a little, not a different game
    expect(wet / dry).toBeLessThan(1 - WET_TURN + 0.02);
    expect(WET_TURN).toBeLessThanOrEqual(0.08); expect(WET_SLIDE).toBeLessThanOrEqual(0.25);
  });

  it('lets a drift slide wider', () => {
    const slide = wet => {
      const { k, c } = solo(); G.wet = wet; Object.assign(c, { right: true, drift: true });
      for (let n = 0; n < 12; n++) updateKart(k, STEP);
      expect(k.drift.active).toBe(true);
      const x = k.pos.x, z = k.pos.z, h = k.heading; updateKart(k, STEP);
      // the angle between where the kart points and where it went
      return Math.abs(wrap(Math.atan2(k.pos.x - x, k.pos.z - z) - h));
    };
    expect(slide(1)).toBeGreaterThan(slide(0) * 1.05);
  });

  it('is read from the race’s weather by the simulation step, the same from the seed alone', () => {
    solo();
    G.layout = { ...G.layout, weather: { keys: [{ t: 0, climate: 'noon' }, { t: 5, climate: 'noon' }, { t: 10, climate: 'overcast' }], needs: { night: false, rain: true } } };
    G.time = 2; simStep(STEP); expect(G.wet).toBe(0);
    G.time = 10 + WET_IN_S; simStep(STEP);
    expect(G.wet).toBeCloseTo(weatherAt(G.layout.weather, G.time).wet, 9); expect(G.wet).toBeGreaterThan(0.9);
    G.layout = { ...G.layout, weather: { keys: [{ t: 0, climate: 'noon' }], needs: { night: false, rain: false } } };
    simStep(STEP); expect(G.wet).toBe(0);
  });
});
