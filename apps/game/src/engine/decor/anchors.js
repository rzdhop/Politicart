// Where a circuit's ambient particles go (engine/ambient.js): the spots the
// decor's builders know and the particles cannot guess -- a café's tables, a
// fountain's jets, the trees along a street, a quay's edge on the water.
//
// A builder marks a spot with anchor(kind, x, z, opts) as it places the
// thing; the ambient builder reads them back with anchorsOf(kind) once the
// decor stands. The list belongs to the build being made (life.js perBuild)
// and is plain data: nothing here allocates a GPU object or draws a random
// number, so the game server and the headless tests carry it at no cost.
import { peekBuild, perBuild, place } from './life.js';

/**
 * Mark a spot of `kind` at (x, z): scale-1 decor coordinates set on the ground plus `y`, or world units with an absolute
 * `y` if `world` (life.js place). Anything else in `opts` is kept on the anchor ({ kind, x, y, z, ... } in world units).
 */
export function anchor(kind, x, z, { y = 0, world = false, ...extra } = {}) {
  const c = place(x, z, { y, world });
  perBuild('ambient:anchors', () => []).push({ ...extra, kind, x: c.x, y: c.y, z: c.z });
}
/** The spots of `kind` the build being made has marked, in the order they were. */
export const anchorsOf = kind => (peekBuild('ambient:anchors') ?? []).filter(a => a.kind === kind);

/**
 * Where the shared furniture stands its crowds along a lap of N samples (track.js furnish): [from, to, side, dense]
 * each, the first one round the start line, the others at three points of the lap on alternate sides.
 */
export const crowdZones = N => [[N - 30, N + 30, -1, true], ...[0.28, 0.5, 0.74].map((f, i) => [Math.floor(N * f), Math.floor(N * f) + 36, i % 2 ? 1 : -1, false])];
