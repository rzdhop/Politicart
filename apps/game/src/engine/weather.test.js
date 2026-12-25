// The weather of a race: a pure function of the seed, the circuit and the
// race clock, so every player of a race sees the same sky with nothing sent.
import { describe, expect, it } from 'vitest';

import { CLIMATES } from './climate.js';
import { TRACKS } from './data.js';
import { chooseLayout } from './layout.js';
import { CHANGE_AT, CHANGE_ODDS, CHANGE_S, CLIMATE_FLAGS, EXPECTED_RACE_S, WET_IN_S, WET_OUT_S, steadyPlan, weatherAt, weatherPlan } from './weather.js';

const startOf = (seed, track) => chooseLayout(track, seed).climate;
const plans = (track, n = 400) => Array.from({ length: n }, (_, seed) => weatherPlan(seed * 2654435761, track, startOf(seed * 2654435761, track)));

describe('weatherPlan', () => {
  it('carries the same flags as the climate presets', () => {
    expect(Object.keys(CLIMATE_FLAGS)).toEqual(Object.keys(CLIMATES));
    for (const [id, c] of Object.entries(CLIMATES)) expect(CLIMATE_FLAGS[id], id).toEqual({ night: c.lampsOn ? 1 : 0, rain: c.rain ? 1 : 0 });
  });

  it('is the same for the same seed, circuit and start, and starts in the layout’s climate at 0', () => {
    for (const track of TRACKS) {
      for (const seed of [1, 77, 0xdeadbeef, 4294967295]) {
        const start = startOf(seed, track), plan = weatherPlan(seed, track, start);
        expect(weatherPlan(seed, track, start)).toEqual(plan);
        expect(plan.keys[0]).toEqual({ t: 0, climate: start });
      }
    }
  });

  it('leaves the layout alone: drawing the weather moves no other stream', () => {
    const track = TRACKS[0], before = chooseLayout(track, 1234);
    weatherPlan(1234, track, before.climate);
    expect(chooseLayout(track, 1234)).toEqual(before);
  });

  it('changes in about six races in ten, to another of the circuit’s own climates, never back to the same', () => {
    for (const track of TRACKS) {
      const all = plans(track), changed = all.filter(p => p.keys.length > 1);
      expect(changed.length / all.length, track.id).toBeGreaterThan(CHANGE_ODDS - 0.08);
      expect(changed.length / all.length, track.id).toBeLessThan(CHANGE_ODDS + 0.08);
      expect(all.some(p => p.keys.length === 5), track.id).toBe(true);           // two changes happen
      for (const p of all) {
        expect([1, 3, 5]).toContain(p.keys.length);
        for (const k of p.keys) expect(track.climates).toContain(k.climate);
        for (let i = 1; i < p.keys.length; i += 2) {
          expect(p.keys[i].climate).toBe(p.keys[i - 1].climate);                 // a change begins in the climate before it
          expect(p.keys[i + 1].climate).not.toBe(p.keys[i].climate);             // and ends in another
          const lasts = p.keys[i + 1].t - p.keys[i].t, slot = CHANGE_AT[(i - 1) / 2];
          expect(lasts).toBeGreaterThanOrEqual(CHANGE_S[0]); expect(lasts).toBeLessThanOrEqual(CHANGE_S[1]);
          expect(p.keys[i].t).toBeGreaterThanOrEqual(slot[0] * EXPECTED_RACE_S); expect(p.keys[i].t).toBeLessThanOrEqual(slot[1] * EXPECTED_RACE_S);
          expect(p.keys[i].t).toBeGreaterThan(p.keys[i - 1].t);                  // in order, never overlapping
        }
      }
    }
  });

  it('says what the scene must build: lamps only for a plan that reaches dusk or night, rain only for one that rains', () => {
    for (const track of TRACKS) {
      for (const p of plans(track, 150)) {
        expect(p.needs.night).toBe(p.keys.some(k => k.climate === 'dusk' || k.climate === 'night'));
        expect(p.needs.rain).toBe(p.keys.some(k => k.climate === 'overcast'));
      }
    }
  });

  it('never changes on a circuit with one climate or none, and takes an unknown start as noon', () => {
    for (let seed = 0; seed < 50; seed++) {
      expect(weatherPlan(seed, { climates: ['night'] }, 'night').keys).toEqual([{ t: 0, climate: 'night' }]);
      expect(weatherPlan(seed, null, 'dawn').keys).toEqual([{ t: 0, climate: 'dawn' }]);
    }
    expect(weatherPlan(3, null, 'fog').keys).toEqual([{ t: 0, climate: 'noon' }]);
    expect(steadyPlan('night')).toEqual({ keys: [{ t: 0, climate: 'night' }], needs: { night: true, rain: false } });
  });
});

describe('weatherAt', () => {
  const plan = { keys: [{ t: 0, climate: 'noon' }, { t: 50, climate: 'noon' }, { t: 80, climate: 'overcast' }, { t: 120, climate: 'overcast' }, { t: 150, climate: 'night' }], needs: { night: true, rain: true } };

  it('holds a climate between changes and eases from one to the next', () => {
    expect(weatherAt(plan, -3)).toEqual({ a: 'noon', b: 'noon', k: 0, night: 0, rain: 0, wet: 0 });
    expect(weatherAt(plan, 49.9)).toMatchObject({ a: 'noon', b: 'noon', k: 0, rain: 0 });
    const mid = weatherAt(plan, 65);
    expect(mid).toMatchObject({ a: 'noon', b: 'overcast', k: 0.5, rain: 0.5, night: 0 });
    expect(weatherAt(plan, 57.5).k).toBeCloseTo(0.15625, 6);                     // smoothstep(0.25)
    expect(weatherAt(plan, 100)).toMatchObject({ a: 'overcast', b: 'overcast', k: 0, rain: 1, night: 0 });
    expect(weatherAt(plan, 135)).toMatchObject({ a: 'overcast', b: 'night', k: 0.5, rain: 0.5, night: 0.5 });
    expect(weatherAt(plan, 9999)).toMatchObject({ a: 'night', b: 'night', k: 0, rain: 0, night: 1 });
  });

  it('is continuous: no strength jumps between two instants a tenth of a second apart', () => {
    let worst = 0;
    for (const track of TRACKS) {
      for (const p of plans(track, 25)) {
        let prev = weatherAt(p, 0);
        for (let t = 0.1; t < 330; t += 0.1) {
          const w = weatherAt(p, t);
          worst = Math.max(worst, Math.abs(w.night - prev.night), Math.abs(w.rain - prev.rain), Math.abs(w.wet - prev.wet));
          prev = w;
        }
      }
    }
    expect(worst).toBeGreaterThan(0);                                            // some plan did change
    expect(worst).toBeLessThan(0.01);                                            // the steepest a 25 s change gets is 0.006 a tenth
  });

  it('wets the road as the rain sets in, fully WET_IN_S after it is complete, and dries it WET_OUT_S after it is gone', () => {
    expect(weatherAt(plan, 50).wet).toBe(0);
    expect(weatherAt(plan, 65).wet).toBeCloseTo(15 / (30 + WET_IN_S), 6);
    expect(weatherAt(plan, 80 + WET_IN_S).wet).toBe(1);
    expect(weatherAt(plan, 150).wet).toBe(1);                                    // still raining a little until the night is complete
    expect(weatherAt(plan, 150 + WET_OUT_S / 2).wet).toBeCloseTo(0.5, 6);
    expect(weatherAt(plan, 150 + WET_OUT_S).wet).toBe(0);
    // a race that starts in the rain starts wet
    expect(weatherAt(steadyPlan('overcast'), 0)).toMatchObject({ rain: 1, wet: 1 });
  });

  it('is evaluated cold: it reads nothing but the plan and the time, and changes neither', () => {
    for (const p of plans(TRACKS[2], 40)) {
      const copy = structuredClone(p);
      const late = [0, 41.3, 77.7, 123.4, 199.9].map(t => weatherAt(p, t));       // a player who joins at each of those times
      for (let t = 0; t <= 200; t += 0.5) weatherAt(p, t);                        // a player who was there all along
      expect([0, 41.3, 77.7, 123.4, 199.9].map(t => weatherAt(p, t))).toEqual(late);
      expect(p).toEqual(copy);
    }
  });
});
