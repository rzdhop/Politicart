// How the build is cut into chunks (vite.config.js), in a module of its own so
// a unit test (src/chunks.test.js) can check the cut against the sources.
//
// Vite 8 bundles with rolldown, whose Rollup-style `manualChunks` also sweeps a
// captured module's dependencies into its group (Three.js ended up in the
// Politibox chunk), so the groups are written in rolldown's own
// `codeSplitting` form with that recursion off. No two static chunks import
// each other (src/chunks.test.js checks the sources for it), so the plain ESM
// evaluation order is enough and `strictExecutionOrder`, which would wrap
// every module in a lazy initialiser, is left off.

/**
 * The race engine: the modules of src/engine that only a race needs (the
 * track and its shared decor, the physics, the items, the powers, the
 * effects, the team race, the pre-build), by path under src/engine without
 * the extension. They are one chunk, reached through engine/racegate.js,
 * which imports engine/raceside.js dynamically once the title is on screen.
 *
 * Nothing outside this list may import one of these statically (the title
 * would wait for the whole race engine again, and the core chunk and the
 * race chunk would import each other); a module that the title, the stage or
 * the Politibox needs belongs to the core and must stay off the list.
 */
export const RACE_MODULES = Object.freeze([
  'ai', 'ambient', 'ballotbox', 'coins', 'cyclists', 'godcmd', 'gpuparticles', 'itemmeshes', 'items', 'lines', 'netrace', 'netstate', 'payload',
  'physics', 'powers', 'prebuild', 'predict', 'race', 'raceevents', 'raceside', 'sections', 'textures', 'track', 'vfx',
  'decor/anchors', 'decor/context', 'decor/crowd', 'decor/flock', 'decor/index', 'decor/instanced', 'decor/life', 'decor/facade-atlas', 'decor/roadside', 'decor/skyline', 'decor/street', 'decor/streetwall', 'decor/trees',
]);

/**
 * Each circuit's decor, a chunk per circuit fetched when the circuit is about
 * to be built (engine/decor/index.js), and the props two circuits share.
 * `[chunk name, the modules under src/engine/decor]`.
 */
export const DECOR_CHUNKS = Object.freeze([
  ['decor-elysee', ['elysee']],
  ['decor-bourbon', ['bourbon']],
  ['decor-versailles', ['versailles']],
  ['decor-montmartre', ['montmartre', 'montmartre-props']],
  ['decor-marseille', ['marseille', 'marseille-corniche', 'marseille-port']],
  ['decor-props-elysee', ['elysee-props']],           // the Élysée and the Palais Bourbon
  ['decor-props-versailles', ['versailles-props']],   // Versailles and Montmartre
]);

const SEP = '[\\\\/]';
/** A pattern for the engine modules `names` (paths under src/engine, '/' separated, no extension). */
const engine = names => new RegExp(`${SEP}src${SEP}engine${SEP}(${names.map(n => n.replace('/', SEP)).join('|')})\\.js$`);

// The output is split into chunks (DEC-055) so a returning player downloads
// only what changed and a first visit paints the title before the race
// engine is even downloaded:
//   three          Three.js r128, the largest and the most stable dependency
//   react          React and ReactDOM
//   engine-core    what the title, the roster, the Garage and the Boutique
//                  need: the state, the karts and their pilots, the cast, the
//                  catalogue, the accounts, the network client, the gates
//   engine-race    RACE_MODULES above, loaded behind the title through
//                  engine/racegate.js
//   decor-*        one per circuit (DECOR_CHUNKS), loaded with its circuit
//   engine-stage   the select stage alone (preview.js and the hemicycle),
//                  loaded on demand through engine/stagegate.js; its drag
//                  input (stageinput.js) stays with the core, the screens
//                  bind it before the stage is loaded
//   engine-box     the Politibox opening (lootbox.js), loaded on demand
//                  through engine/boxgate.js
//   screens-admin  the Workshop, the dashboard and the god console, which
//                  only the admin's session renders (React.lazy in ui/App.tsx
//                  and ui/Hud.tsx)
// Everything else (the UI, the design system, game.js) is the entry chunk.
// The engine's foundation (state.js, primitives.js, util.js...) is in the
// core rather than the entry so no two static chunks import each other: a
// chunk cycle would evaluate a module before the bindings its top-level code
// reads exist.
export const codeSplitting = {
  includeDependenciesRecursively: false,
  groups: [
    { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/, priority: 10 },
    { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 10 },
    { name: 'engine-stage', test: engine(['preview', 'hemicycle']), priority: 5 },
    { name: 'engine-box', test: engine(['lootbox']), priority: 5 },
    { name: 'screens-admin', test: /[\\/]src[\\/]ui[\\/](screens[\\/]AdminScreen|screens[\\/]DashboardScreen|GodConsole)\.tsx$/, priority: 5 },
    ...DECOR_CHUNKS.map(([name, modules]) => ({ name, test: engine(modules.map(m => 'decor/' + m)), priority: 5 })),
    { name: 'engine-race', test: engine(RACE_MODULES), priority: 4 },
    { name: 'engine-core', test: /[\\/]src[\\/]engine[\\/]/, priority: 1 },
  ],
};
