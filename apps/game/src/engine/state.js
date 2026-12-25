// The game's shared mutable state.
//
// This module exists so that the engine modules can read the same `G` and the
// same tunables without importing each other -- which is what would otherwise
// make this split circular, since `game.js` imports them all.
//
// `G` is a single mutable object, carried over from the original file. It
// mixes engine state (karts, samples, hazards) with selection state (charIdx,
// trackIdx, thumbs) that the menus write. `G.state` is not a field any more:
// it is a read-only view of engine/machine.js, so there is one record of
// where the game is and assigning to it throws (see stage 11, DEC-011).

import { getState } from './machine.js';

// samples grew from 600 to 900 and then 1800 with the circuits (scale 1.5, then 3), keeping
// the spacing between them. roadHalfWidth is the default half-width: each circuit carries
// its own (DEC-050), which buildTrack puts in G.hw and in every sample's `hw` (a `narrow`
// feature pinches it), and that is what the engine reads. A bike lane runs along the road's
// right-hand edge (lateral offsets, right is +): bikeLane is its offsets at the default
// width, bikeLaneOf(hw) the same lane on a road of half-width hw.
/**
 * The drift's tuning (owner decision D7), measured with a driver who drifts
 * every bend on the five circuits. Before: 43 to 104 s of a race against a
 * wall and no super mini-turbo, for two reasons. `slip` is how far the kart's
 * travel swings outside its nose, in radians: 0.35 threw it 1 m outwards for
 * every 3 m travelled. And a drift turned at `turn` +/- `steer` of the
 * normal rate, 0.6 at the least with full counter-steer: a circle of 31 m at
 * top speed, tighter than any bend here, so a held drift always ended in the
 * inside wall. With `turn` equal to `steer`, counter-steer holds the kart
 * straight and steering in turns tighter than without drifting: the same
 * driver now touches a wall for under a second on four circuits (4 s at
 * Versailles) and earns 5 to 10 super mini-turbos.
 * `mini` and `super` are the seconds of drift that earn each mini-turbo,
 * `sparks` when the sparks show.
 */
export const DRIFT = { slip: 0.15, turn: 0.65, steer: 0.65, sparks: 0.25, mini: 0.7, super: 1.4 };
export const CFG = { roadHalfWidth: 15, samples: 1800, laps: 1, numAI: 5, powerCooldown: 24, bikeLane: { inner: 10.3, outer: 13.9 } };
/** The bike lane's lateral offsets on a road of half-width `hw`: 4.7 m to 1.1 m in from the right-hand kerb. */
export const bikeLaneOf = hw => ({ inner: hw - 4.7, outer: hw - 1.1 });
/** The simulation's fixed step: the server's race worker ticks at 60 Hz, and a networked client predicts its own kart at the same step (DEC-052). */
export const STEP = 1 / 60;
/** The simulation steps one displayed frame may run: a slow frame shows the race a little late, never a jump. */
export const MAX_STEPS = 4;
/** A frame this close to a whole step still gets it (s): a 60 Hz screen whose frames run a hair short steps once a frame. */
export const STEP_SLACK = 5e-4;
/**
 * The fixed-step clock every displayed race runs on, solo (race.js stepRace)
 * and networked (netrace.js): add a frame's `dt` to the time not yet
 * simulated, `acc`, and take the steps that are due, MAX_STEPS at most.
 * Returns `{ steps, acc }`. What a step borrowed from the slack stays owed
 * (acc goes slightly negative), so the race runs at exactly 60 steps a second
 * whatever the screen's rate; what MAX_STEPS left undone is dropped.
 */
export function takeSteps(acc, dt) {
  acc += dt; let steps = 0;
  while (acc >= STEP - STEP_SLACK && steps < MAX_STEPS) { acc -= STEP; steps++; }
  return { steps, acc: Math.min(Math.max(acc, -STEP_SLACK), STEP) };
}

/**
 * Graphics detail. 'high' adds segments and shadows, 'low' lightens both.
 *
 * Exported through functions rather than as a binding: an imported `let` is
 * read-only for the importer, and the title screen's toggle has to change it.
 */
let poly = 'high';
export const getPoly = () => poly;
export const seg = () => (poly === 'high' ? 28 : 10);
export const SHADOWS = () => poly === 'high';

/** Flip the detail level and return what it became. */
export function togglePoly() {
  poly = poly === 'low' ? 'high' : 'low';
  return poly;
}

export const G = {
  scene: null, track: null, karts: [], player: null, samples: [], N: 0, trackLength: 0,
  hazards: [], projectiles: [], itemBoxes: [], boxBatch: null, coins: [], coinMesh: null, animated: [], crowd: [], ramps: [], pits: [], pads: [], crossings: [], time: 0, countdown: 0, charIdx: 0, trackIdx: 0,
  goals: [], eventPlan: null, eventBanner: null, urnRush: 0, coinRain: 0,   // the run's goals and live events (goals.js, raceevents.js)
  resultsAt: Infinity, wrongTimer: 0, laps: CFG.laps, previewKart: null, previewScene: null, sun: null, thumbs: {}, thumbPoly: null,
  // the race's seed and what it drew (DEC-049): the layout (engine/layout.js), the race's own
  // random stream, and the circuit's half-width (DEC-050); entitySeq numbers hazards and
  // projectiles so snapshots can name them, static obstacles first (reset before buildTrack)
  seed: 0, layout: null, rng: null, hw: CFG.roadHalfWidth, entitySeq: 0,
  // The race's climate (climate.js applyClimate): the preset applied, the sun's offset from the followed kart, the lamp heads
  // the decor registered (lit at night), and what the race allocated and frees with its scene (disposable, race.js disposeScene).
  climate: null, sunOffset: null, lamps: [], disposables: [],
  // The weather as the scene shows it now (climate.js updateWeather), and the ground materials the rain darkens (track.js).
  weather: null, wetMats: [], nightMats: [], hazeMats: [], nightVis: [],
  wet: 0,   // how wet the road is at this instant of the race, 0..1 (race.js simStep, from the layout's weather): the physics reads it
  // True while a networked client re-simulates its own kart (predict.js, DEC-052): messages, sounds, laps,
  // the item roll and the mesh's pose are the server's word or the frame's, so the step leaves them alone.
  replaying: false,
  // True while a displayed solo frame runs its fixed steps (race.js stepRace): the steps leave the karts' meshes alone
  // and the frame poses them once, between the last two steps.
  framePose: false,
  // The local kart's effects for the HUD and the camera (vfx.js, DEC-053): hit flash, shake, landing dip, boost kick,
  // lap flash, and a count of items gone from the slot. Null headless and between races.
  fxHud: null,
};
Object.defineProperty(G, 'state', { enumerable: true, get: getState });
/** The next entity id: hazards and projectiles carry one so a snapshot can name them (DEC-014); static obstacles take theirs at build. */
export const nextEntityId = () => (G.entitySeq = (G.entitySeq || 0) + 1);
/** Whether (x, z) is at least `margin` metres clear of the road's edge, at the road's width where it passes. */
export function isClear(x, z, margin) {
  for (let i = 0; i < G.N; i += 2) { const s = G.samples[i]; const lim = (s.hw ?? G.hw) + margin; if ((s.x - x) ** 2 + (s.z - z) ** 2 < lim * lim) return false; }
  return true;
}
/** The road's height under (x, z): the nearest sample's y (0 before a circuit is built). A full search; for spawns, not for every frame. */
export function roadYAt(x, z) {
  let best = null, bd = Infinity;
  for (let i = 0; i < G.N; i++) { const s = G.samples[i]; const d = (s.x - x) ** 2 + (s.z - z) ** 2; if (d < bd) { bd = d; best = s; } }
  return best ? best.y || 0 : 0;
}

/**
 * Where hazard `h` stands on the road, worked out once and kept on it: `ri`
 * the nearest sample's index, `rl` its lateral offset there (right is +).
 * Hazards never move, so the answer holds for their whole life. The opponents
 * steer round them in the road's own frame (ai.js) and a kart put back on
 * the road is given a clear line (physics.js recoverStuck).
 */
export function hazardRoad(h) {
  if (h.ri === undefined) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < G.N; i++) { const s = G.samples[i]; const d = (s.x - h.x) ** 2 + (s.z - h.z) ** 2; if (d < bd) { bd = d; best = i; } }
    const s = G.samples[best]; h.ri = best; h.rl = s ? (h.x - s.x) * s.sx + (h.z - s.z) * s.sz : 0;
  }
  return h;
}

/**
 * Register a texture or a material the race allocated for this scene only,
 * so race.js disposeScene frees it with the scene's geometries instead of
 * leaking it race after race. Returns it. Never register what a cache owns
 * (primitives.mat, textPlane, the TEX bakes): those outlive the race.
 */
export function disposable(x) { G.disposables.push(x); return x; }
