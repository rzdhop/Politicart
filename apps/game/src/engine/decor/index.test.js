// The circuits' decor on demand (decor/index.js): a circuit is playable before
// its decor's chunk is here, a build spread over frames waits for it without
// spinning, and a build made in one call says what is missing instead of hanging.
// (The test setup, decor/all.js, registers the five; a test takes one out to play the browser's cold start.)
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CHARACTERS, TRACKS } from '../data.js';
import { resetMachine } from '../machine.js';
import { dropPrebuild, prebuildFrame, prebuildStatus, requestPrebuild, STREAM, streamFrame, streamStatus } from '../prebuild.js';
import { startField } from '../race.js';
import { G } from '../state.js';
import { buildTrack, buildTrackPhases, DECOR_WAIT, PLAYABLE, surfacesOf } from '../track.js';
import { BUILDERS, DECOR_SURFACES, decorIdOf, decorState, loadDecor, registerDecor } from './index.js';

const ELYSEE = TRACKS.findIndex(t => t.id === 'elysee');
let kept;
/** Take the Élysée's decor out of the registry, as on a page that has not fetched its chunk. */
function unload() { kept = [BUILDERS.elysee, DECOR_SURFACES.elysee]; delete BUILDERS.elysee; delete DECOR_SURFACES.elysee; }

describe('the decor registry', () => {
  beforeEach(() => { resetMachine('tracks'); G.charIdx = 0; G.trackIdx = ELYSEE; dropPrebuild(); kept = null; });
  afterEach(() => { if (kept && !BUILDERS.elysee) registerDecor('elysee', ...kept); STREAM.on = false; dropPrebuild(); });

  it('knows the five circuits, and dresses an unknown one as the park', async () => {
    for (const t of TRACKS) expect(decorState(decorIdOf(t)), t.id).toBe('ready');
    expect(TRACKS.map(decorIdOf)).toEqual(TRACKS.map(t => t.id));
    expect(decorIdOf({ id: 'nowhere' })).toBe('versailles');
    expect(await loadDecor('nowhere')).toBe(false);
  });

  it('fetches a circuit\'s decor once, on demand', async () => {
    unload();
    expect(decorState('elysee')).toBe('absent');
    expect(surfacesOf(TRACKS[ELYSEE])).toEqual(['asphalt', 'grass']);   // the road's and the ground's: the decor's are not known yet
    const a = loadDecor('elysee'), b = loadDecor('elysee');
    expect(b).toBe(a);
    expect(decorState('elysee')).toBe('loading');
    expect(await a).toBe(true);
    expect(decorState('elysee')).toBe('ready');
    expect(BUILDERS.elysee).toBe(kept[0]);
    expect(surfacesOf(TRACKS[ELYSEE])).toEqual(expect.arrayContaining([...kept[1]]));
  });

  it('a circuit is playable before its decor is here; the build waits, then dresses it', async () => {
    unload();
    const scene = new THREE.Scene(), gen = buildTrackPhases(scene, TRACKS[ELYSEE], { seed: 7 });
    const seen = [];
    let r = gen.next();
    while (!r.done && r.value !== DECOR_WAIT) { seen.push(r.value); r = gen.next(); }
    expect(seen.at(-1)).toBe(PLAYABLE);
    expect(G.samples.length).toBeGreaterThan(100);              // the road is there
    expect(decorState('elysee')).toBe('loading');               // and the wait itself asked for the chunk
    expect(gen.next().value).toBe(DECOR_WAIT);                  // asking again builds nothing
    await loadDecor('elysee');
    const before = scene.userData.world.children.length;
    for (r = gen.next(); !r.done; r = gen.next()) expect(r.value).not.toBe(DECOR_WAIT);
    expect(scene.userData.world.children.length).toBeGreaterThan(before);
    expect(scene.userData.decor.length).toBeGreaterThan(0);
  });

  it('a build made in one call says what is missing instead of waiting for ever', () => {
    unload();
    expect(() => buildTrack(new THREE.Scene(), TRACKS[ELYSEE], { seed: 7 })).toThrow(/decor of circuit "elysee" is not loaded/);
    registerDecor('elysee', ...kept); unload();
    expect(() => startField([{ def: CHARACTERS[0], isAI: true }], { seed: 7 })).toThrow(/not loaded/);
    // the game server's build has no decor and needs no chunk
    expect(() => buildTrack(new THREE.Scene(), TRACKS[ELYSEE], { seed: 7, decor: false })).not.toThrow();
  });

  it('the pre-build asks for the chunk when the circuit is chosen and idles until it lands', async () => {
    unload();
    requestPrebuild(ELYSEE);
    expect(decorState('elysee')).toBe('loading');
    let frames = 0;
    while (prebuildFrame({ budget: 50 }) && decorState('elysee') === 'loading' && frames < 2000) {
      frames++;
      if (prebuildStatus().phase === PLAYABLE) break;
    }
    // past the playable part every frame is a wait: one step, nothing built, the status unchanged
    for (let i = 0; i < 5; i++) { expect(prebuildFrame({ budget: 50 })).toBe(true); expect(prebuildStatus().built).toBe(false); }
    await loadDecor('elysee');
    while (prebuildFrame({ budget: 50 }) && frames++ < 5000) { /* the decor, then the fold */ }
    expect(prebuildStatus().built).toBe(true);
  });

  it('a streamed race starts on the road and gets its decor when the chunk lands', async () => {
    unload();
    STREAM.on = true;
    startField([{ def: CHARACTERS[0], isAI: false, local: true }], { seed: 7 });
    expect(streamStatus()?.building).toBe(true);
    const world = G.scene.userData.world, n0 = world.children.length;
    for (let i = 0; i < 5; i++) expect(streamFrame({ budget: 8 })).toBe(true);   // waiting: no spin, nothing added
    expect(world.children.length).toBe(n0);
    await loadDecor('elysee');
    let frames = 0; while (streamFrame({ budget: 8 }) && frames++ < 5000) { /* the decor streams in */ }
    expect(streamStatus()).toBeNull();
    expect(world.children.length).toBeGreaterThan(n0);
  });
});
