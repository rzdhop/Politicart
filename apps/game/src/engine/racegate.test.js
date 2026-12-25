// The gate to the race engine (racegate.js): before the chunk is here every
// call says "no race", what was asked is remembered, and it is applied when
// the chunk lands. (This file's module registry starts with the gate closed:
// the test setup does not open it.)
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { TRACKS } from './data.js';
import { resetMachine } from './machine.js';
import * as gate from './racegate.js';
import { G } from './state.js';

describe('the race gate, before the race engine is here', () => {
  beforeAll(() => { resetMachine('title'); });

  it('answers that there is no race, and builds nothing', () => {
    expect(gate.raceLoaded()).toBe(false);
    expect(gate.isNetRace()).toBe(false);
    expect(gate.netLatency()).toBeNull();
    expect(gate.prebuildStatus()).toBeNull();
    expect(gate.streamStatus()).toBeNull();
    expect(gate.prebuildFrame({ budget: 8 })).toBe(false);
    expect(gate.streamFrame({ budget: 8 })).toBe(false);
    expect(gate.stepRace(0.016)).toBeNull();
    expect(gate.netStep(0.016)).toBeNull();
    expect(gate.raceBudget()).toBe(0);
    expect(gate.applyGodCommand({ type: 'end' }, null)).toEqual({ ok: false, text: '' });
    for (const quiet of [gate.renderRace, gate.cullDecor, gate.endRace, gate.pressItem, gate.pressPower, gate.primeCountdown]) expect(() => quiet()).not.toThrow();
    expect(() => gate.startRace()).toThrow(/not loaded/);
  });

  it('remembers what was asked, and applies it when the engine lands', async () => {
    const last = TRACKS.length - 1, results = vi.fn();
    gate.setStreaming(true);
    expect(gate.streaming()).toBe(true);
    gate.onNetResults(results);
    expect(gate.requestPrebuild(0)).toBeNull();
    expect(gate.requestPrebuild(last)).toBeNull();      // the latest circuit asked for is the one built
    G.trackIdx = last;
    const m = await gate.loadRace();
    expect(gate.raceLoaded()).toBe(true);
    expect(m.STREAM.on).toBe(true);
    expect(gate.prebuildStatus()?.trackIdx).toBe(last);
    expect(gate.raceBudget()).toBe(m.BUDGET_MS);
    expect(await gate.loadRace()).toBe(m);              // once
    gate.setStreaming(false);
    expect(m.STREAM.on).toBe(false);
    m.requestPrebuild(0); expect(gate.prebuildStatus()?.trackIdx).toBe(0);
  });
});
