// The race engine as the page reaches it: the one module racegate.js imports
// dynamically, re-exporting what game.js, the store and the touch controls
// call on the race, the pre-build, the team race, the items and the powers.
// Everything behind it (the track, the physics, the items, the effects, the
// network race: vite.config.js engine-race) is downloaded after the title is
// on screen, not before it.
//
// Only racegate.js imports this. The game server and the tests import the
// race modules themselves, as before.
export { cullDecor, endRace, renderRace, startRace, stepRace } from './race.js';
export { BUDGET_MS, prebuildFrame, prebuildStatus, primeCountdown, requestPrebuild, STREAM, streamFrame, streamStatus } from './prebuild.js';
export { beginNetRace, isNetRace, netLatency, netStep, onNetResults, pressItem, pressPower } from './netrace.js';
export { applyGodCommand } from './godcmd.js';
export { useItem } from './items.js';
export { usePower } from './powers.js';
