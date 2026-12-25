// The themed decor of each circuit, by circuit id: a registry filled on demand.
//
// A circuit's decor is only ever seen, and a race is run on one circuit: the
// five builders (and the props only they use) are five chunks of the build
// (vite.config.js decor-*), fetched when their circuit is about to be built,
// not shipped to every visitor with the race engine. loadDecor(id) fetches
// one; buildTrackPhases (track.js) waits for it after the circuit is playable,
// so a race never waits for walls it cannot see yet (DEC-074).
//
// Headless (the tests, any script that builds a whole circuit at once) there
// is no waiting: import './all.js' first, which registers the five statically.
// The game server builds no decor at all and needs neither.
//
// A builder is a generator: it yields between its sections, so the pre-build
// can slice the decor over frames; `scene` is the scale-1 decor group, `world`
// the real scene for pieces placed from G.samples or built in world units
// (landmarks whose domes and wheels must stay round).

/** Each circuit's chunk: resolves to [builder, the surface kinds its decor uses]. */
const LOADERS = {
  elysee: () => import('./elysee.js').then(m => [m.buildElysee, m.SURFACES]),
  bourbon: () => import('./bourbon.js').then(m => [m.buildBourbon, m.SURFACES]),
  versailles: () => import('./versailles.js').then(m => [m.buildVersailles, m.SURFACES]),
  montmartre: () => import('./montmartre.js').then(m => [m.buildMontmartre, m.SURFACES]),
  marseille: () => import('./marseille.js').then(m => [m.buildMarseille, m.SURFACES]),
};

/** The builders registered so far, by circuit id. */
export const BUILDERS = {};
/** The surface kinds each registered circuit's decor uses, by circuit id (track.js bakes them before the decor is built). */
export const DECOR_SURFACES = {};
/** The loads in flight, and the ids whose last load failed. */
const loading = {}, failed = new Set();

/** The decor a circuit is dressed with: its own, or the park's for a circuit that has none. */
export const decorIdOf = track => (track && Object.hasOwn(LOADERS, track.id) ? track.id : 'versailles');

/** Put circuit `id`'s builder and surface kinds in the registry (all.js, loadDecor). */
export function registerDecor(id, build, surfaces) { BUILDERS[id] = build; DECOR_SURFACES[id] = surfaces; failed.delete(id); }

/** 'ready', 'loading', 'failed' (the last load did not arrive: offline, a chunk gone after a deployment) or 'absent' (never asked for). */
export const decorState = id => (BUILDERS[id] ? 'ready' : loading[id] ? 'loading' : failed.has(id) ? 'failed' : 'absent');

/**
 * Fetch circuit `id`'s decor (once; a failed load is tried again when asked
 * again). Resolves to whether it is registered; never rejects.
 */
export function loadDecor(id) {
  if (BUILDERS[id]) return Promise.resolve(true);
  if (!Object.hasOwn(LOADERS, id)) return Promise.resolve(false);
  if (!loading[id]) {
    failed.delete(id);
    loading[id] = LOADERS[id]().then(
      ([build, surfaces]) => { registerDecor(id, build, surfaces); return true; },
      () => { failed.add(id); return false; },
    ).finally(() => { delete loading[id]; });
  }
  return loading[id];
}
