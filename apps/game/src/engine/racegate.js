// The gate to the race engine: the track, the physics, the items, the
// effects and the team race are a chunk of their own (vite.config.js
// engine-race, entered through raceside.js), fetched once the title is on
// screen rather than before it, since the title, the roster, the Garage and
// the Boutique need none of it. game.js, the store and the touch controls
// call the race through this module, as they call the select stage through
// stagegate.js and the Politibox through boxgate.js.
//
// Before the chunk is here there is no race, and every call says so: no team
// race is on, nothing is built ahead, a frame has nothing to step or draw.
// What must not be lost is remembered and applied when the chunk lands: the
// circuit asked to be built ahead, whether races stream their decor, the
// store's listener for a team race's results, and a team race the server
// started in the meantime (its start message is replayed; the lobby asks for
// the chunk long before, so that is a slow connection's corner case).
//
// A race can only be started through startRace, which the store awaits
// (loadRace), or through a team race's start, replayed after the load: the
// machine never reaches the countdown without the chunk.
//
// Headless-safe: nothing here touches the DOM at import. The game server
// never imports this; the tests load the chunk ahead (src/test-setup.js), so
// every call is synchronous for them, as it was.
import { getState, onTransition } from './machine.js';
import { onRace } from './net.js';
import { G } from './state.js';

/** @type {typeof import('./raceside.js') | null} */
let mod = null;
/** @type {Promise<typeof import('./raceside.js')> | null} */
let loading = null;
/** What was asked before the chunk arrived, applied in loaded(). */
const wanted = { stream: /** @type {boolean | null} */ (null), prebuild: /** @type {any[] | null} */ (null), results: /** @type {((r: any) => void) | null} */ (null), race: /** @type {any} */ (null) };

function loaded(m) {
  mod = m;
  if (wanted.stream !== null) m.STREAM.on = wanted.stream;
  if (wanted.results) m.onNetResults(wanted.results);
  // The pre-build listens to the machine (prebuild.js): a screen it would have heard of is told now.
  const state = getState();
  if (wanted.race) m.beginNetRace(wanted.race);
  else if (wanted.prebuild) m.requestPrebuild(...wanted.prebuild);
  else if (state === 'tracks' || state === 'results') m.requestPrebuild(G.trackIdx);
  wanted.prebuild = wanted.race = null;
  return m;
}

/**
 * Start loading the race chunk (once); resolves to raceside.js's exports. A
 * failed load (offline, a chunk gone after a deployment) rejects and is tried
 * again by the next call.
 */
export function loadRace() {
  if (!loading) loading = import('./raceside.js').then(loaded, e => { loading = null; throw e; });
  return loading;
}
/** Whether the race engine is here, so a caller may reach it synchronously. */
export const raceLoaded = () => !!mod;

// The server may start a team race before the chunk is here (netrace.js takes this handler over when it loads):
// its start is kept and replayed. Leaving the title asks for the chunk, so a lobby has it long before a race.
onRace(m => { wanted.race = m; loadRace().catch(() => { wanted.race = null; }); });
onTransition(to => { if (to !== 'title') loadRace().catch(() => {}); });

// ---- races
/** Whether races start as soon as their circuit is playable and stream the decor in (prebuild.js STREAM): the browser's choice, game.js. */
export function setStreaming(on) { wanted.stream = on; if (mod) mod.STREAM.on = on; }
/** Whether races stream their decor (false headless, and before game.js said so). */
export const streaming = () => (mod ? mod.STREAM.on : wanted.stream === true);
/** Start a solo race (race.js startRace). The chunk must be here: the store awaits loadRace() first. */
export function startRace(opts) { if (!mod) throw new Error('The race engine is not loaded: await loadRace() before startRace().'); return mod.startRace(opts); }
/** A solo race's frame (race.js stepRace): the HUD's payload, or null without the chunk. */
export const stepRace = dt => (mod ? mod.stepRace(dt) : null);
/** Draw the race scene (race.js renderRace). */
export function renderRace() { if (mod) mod.renderRace(); }
/** Hide the decor the fog covers, once the stream is done (race.js cullDecor). */
export function cullDecor() { if (mod) mod.cullDecor(); }
/** End the race at once (race.js endRace; the end-to-end suite's seam). */
export function endRace() { if (mod) mod.endRace(); }
/** Use the local kart's item, in a solo race (items.js useItem). */
export function useItem(kart) { if (mod) mod.useItem(kart); }
/** Use the local kart's power, in a solo race (powers.js usePower). */
export function usePower(kart) { if (mod) mod.usePower(kart); }
/** The admin's god command on a solo race (godcmd.js applyGodCommand): `{ ok, text }`. */
export const applyGodCommand = (cmd, kart) => (mod ? mod.applyGodCommand(cmd, kart) : { ok: false, text: '' });

// ---- the circuit built ahead, and the decor streamed in (prebuild.js)
/** A frame's budget for the pre-build and the stream, ms (prebuild.js BUDGET_MS); 0 without the chunk. */
export const raceBudget = () => (mod ? mod.BUDGET_MS : 0);
/** Build circuit `trackIdx` ahead (prebuild.js requestPrebuild); remembered, the latest only, until the chunk lands. */
export function requestPrebuild(trackIdx, opts) {
  if (mod) return mod.requestPrebuild(trackIdx, opts);
  wanted.prebuild = opts === undefined ? [trackIdx] : [trackIdx, opts];
  loadRace().catch(() => {});
  return null;
}
/** A menu frame's share of the pre-build (prebuild.js prebuildFrame): whether work is left. */
export const prebuildFrame = opts => (mod ? mod.prebuildFrame(opts) : false);
/** What is built ahead (prebuild.js prebuildStatus), or null. */
export const prebuildStatus = () => (mod ? mod.prebuildStatus() : null);
/** The countdown's share of priming the items' materials (prebuild.js primeCountdown). */
export function primeCountdown(opts) { if (mod) mod.primeCountdown(opts); }
/** A race frame's share of the decor's stream (prebuild.js streamFrame): whether work is left. */
export const streamFrame = opts => (mod ? mod.streamFrame(opts) : false);
/** What is left of the stream (prebuild.js streamStatus), or null. */
export const streamStatus = () => (mod ? mod.streamStatus() : null);

// ---- the team race (netrace.js)
/** Whether the race on screen is a networked one. */
export const isNetRace = () => (mod ? mod.isNetRace() : false);
/** The connection's measures as the HUD shows them, or null outside a team race. */
export const netLatency = () => (mod ? mod.netLatency() : null);
/** A team race's frame (netrace.js netStep): the HUD's payload. */
export const netStep = dt => (mod ? mod.netStep(dt) : null);
/** Tell `fn(results)` when a team race ends; remembered until the chunk lands. */
export function onNetResults(fn) { wanted.results = fn; if (mod) mod.onNetResults(fn); }
/** Count an item or a power press for the server (netrace.js). */
export function pressItem() { if (mod) mod.pressItem(); }
export function pressPower() { if (mod) mod.pressPower(); }
