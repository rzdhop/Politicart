// The decor builders' shared context (stage 0 split of track.js).
//
// Things every builder reads or writes, kept here so the circuits'
// builders (engine/decor/<id>.js), the shared street props (street.js) and
// the track itself (track.js) can live in separate modules without a cycle:
//
// - still(): marks decor that never moves inside itself for the "légers"
//   fold (DEC-047); STILL is the list track.js folds and clears.
// - DS: the scale of the circuit being built; the themed decor is written in
//   scale-1 coordinates, so its clearance checks against the road multiply
//   by it (track.js sets it through setDecorScale).
// - nOf(): figure counts drop by half on 'low' detail (phones), big pieces stay.
// - yAt(): the ground's height under a world point (DEC-050): the road's own
//   height on the road and its pavement, a blend down the embankment beside
//   it, and the terrain further out -- the road's height spread over the
//   ground around it, plus the track's buttes (setTerrain takes the samples,
//   shapeGround lays the heights on the lattice track.js draws, so decor
//   placed through yAt sits on what is drawn).
// - the coast: a circuit whose road runs above the sea (data.js `coast`) has
//   the ground past that stretch of road cut down under the sea's level, so
//   the water is one flat sheet and the land falls into it (coastline, atSea).
import { G, getPoly, isClear } from '../state.js';

/** Decor marked still, in build order; track.js folds and empties it in place. */
export const STILL = [];
/** Mark decor that never moves inside itself (a group, or a mesh standing alone) for the "légers" fold; returns it. */
export const still = o => { STILL.push(o); return o; };

/** Scale of the circuit being built (a live binding: importers read the current value). */
export let DS = 1;
/**
 * The circuit scale the builders' world-unit layouts were drawn for: the
 * Élysée's palace, the Seine's quais, Versailles' bassins and the rest were
 * placed in metres around a road drawn at scale 3. Since the races became one
 * long lap (DEC-061) the circuits are drawn at 4.5; `K` (DS / LAYOUT_SCALE) is
 * the factor those world positions, and the lengths of what runs along the
 * road (rivers, quais, sea sheets), grow by so the landmarks keep framing the
 * road. Buildings, props and people keep their size.
 */
export const LAYOUT_SCALE = 3;
/** DS / LAYOUT_SCALE, a live binding like DS: 1 on a circuit drawn at scale 3, 1.5 at 4.5. */
export let K = 1;
export function setDecorScale(s) { DS = s; K = s / LAYOUT_SCALE; }
/**
 * A world coordinate `v` of such a layout that belongs with a point of the
 * road `d` metres away along that axis (v - d is the road's coordinate at
 * scale 3): moved out with that road point by K, still d metres from it. For
 * what must stay by the road (a square at its kerb, a hill just past it)
 * where `v * K` would leave it further off.
 */
export const follow = (v, d) => v * K - d * (K - 1);
/** Whether (x, z), in scale-1 coordinates, is at least `margin` metres (scale-1) clear of the road. */
export const clearAt = (x, z, margin) => isClear(x * DS, z * DS, margin * DS);

/** Figure counts drop by half on 'low' detail (phones), big pieces stay. */
export const nOf = n => (getPoly() === 'high' ? n : Math.ceil(n / 2));

// ---------- The ground's height (DEC-050) ----------
/** The pavement's reach beyond the road's edge, and the embankment's width beyond that, in metres. */
export const PAVEMENT = 6, EMBANK = 34;
/**
 * The ground plain (track.js groundMesh): GROUND_SIZE metres square in
 * GROUND_CELLS cells a side on "détaillés", its heights following the terrain
 * within TERRAIN_REACH of the origin (every circuit's loop and the terrain's
 * RADIUS around it fit inside), flat beyond. elysee-props.js groundY reads
 * the same lattice.
 */
export const GROUND_SIZE = 4000, GROUND_CELLS = 128, TERRAIN_REACH = 1200;
/** How far the road's height reaches into the terrain around it, and where it starts fading to the flat plain. */
const RADIUS = 220, FADE = 150;
let coarse = [], flat = true, hills = [], lattice = null, cells = 0, coast = null;

// ---------- The coast ----------
/**
 * The sea's level, in metres: every sheet of open water lies flat at this height, a little over the plain's 0 so the
 * plain that runs on under it never shows through.
 */
export const SEA_LEVEL = 0.03;
/**
 * A coast's measures, in metres. The sea bed the ground is cut down to (never seen: the water is opaque, the depth only
 * sets how steep the lattice's last triangles fall); how far past the road's edge the sea's sheet starts (under the
 * embankment, clear of the pavement); and how far past it the ground is cut: just past the pavement, so the embankment
 * itself is the slope that drops to the water.
 */
const SEA_BED = -8, SHORE_IN = PAVEMENT + 2, CUT_IN = PAVEMENT + 4;

/**
 * The coast of the circuit being built, or null: `shore` is the sea's inner edge in plan, a line of [x, z] points
 * running beside the road (SHORE_IN past its edge) with z growing; `edge` the x the open sea starts at, where the
 * sheet along the coast ends; `side` the sign of the samples' side normal on the sea's side; `first` and `last` the
 * samples' indices the coast runs between. Decor builders read it to lay the water and dress the shore.
 */
export const coastline = () => coast;

/** The x of line `pts` ([x, z] points, z growing) at `z`, clamped to its ends. */
function xOn(pts, z) {
  let a = 0, b = pts.length - 1;
  if (z <= pts[0][1]) return pts[0][0]; if (z >= pts[b][1]) return pts[b][0];
  while (b - a > 1) { const m = (a + b) >> 1; if (pts[m][1] <= z) a = m; else b = m; }
  const [x0, z0] = pts[a], [x1, z1] = pts[b];
  return x0 + (x1 - x0) * (z - z0) / (z1 - z0);
}

/**
 * Whether (x, z), world metres, is on the sea's side of the coast: past the road's pavement, on the slope down to the
 * water or in it, between the two ends of the coast. `margin` moves the line that much inland (and past the ends), for
 * a piece as wide. Always false on a circuit without a coast.
 */
export function atSea(x, z, margin = 0) {
  if (!coast || z < coast.z0 - margin || z > coast.z1 + margin) return false;
  return (x - xOn(coast.shore, z)) * coast.out > -margin;
}

/**
 * Take the circuit's coast (data.js `coast`, its `edge` in world metres): between lap fractions `from` and `to` the
 * land past the road, on the side of the line x = `edge`, is sea out to that line and beyond. The coast's two lines
 * are laid `d` metres past the road's edge, a point every fourth sample, kept to a z that only grows: the stretch
 * must run north-south enough for each z to cross it once, as the sea's sheet is cut in rows of constant z.
 */
function setCoast(samples, { from, to, edge }) {
  const N = samples.length, first = Math.round(from * N), last = Math.round(to * N), mid = samples[(first + last) >> 1];
  const out = Math.sign(edge - mid.x), side = Math.sign(mid.sx * out) || 1;
  const line = d => {
    const pts = [];
    for (let i = first; i <= last; i += 4) { const s = samples[i % N], l = side * ((s.hw || 0) + d); pts.push([s.x + s.sx * l, s.z + s.sz * l]); }
    if (pts[0][1] > pts[pts.length - 1][1]) pts.reverse();
    return pts.filter((p, k) => k === 0 || p[1] > pts[k - 1][1] + 1e-3);
  };
  const shore = line(SHORE_IN);
  coast = { first, last, side, out, edge, shore, cut: line(CUT_IN), z0: shore[0][1], z1: shore[shore.length - 1][1] };
}

/**
 * Take the circuit's samples for the terrain: every fourth one is enough for the blend. Call after G.samples is set.
 * `buttes` are the track's hills ([x, z, radius, height] in world metres): knolls of their own beside the road's relief.
 * `shore` is the track's coast ({ from, to, edge }, setCoast), if its road runs above the sea.
 */
export function setTerrain(samples, buttes = [], shore = null) {
  coarse = []; flat = !buttes.length; hills = buttes; lattice = null; coast = null;
  for (let i = 0; i < samples.length; i += 4) {
    const s = samples[i]; let low = Infinity;   // the lowest the road's surface gets round this sample: its camber drops one pavement
    for (let k = i; k < i + 4 && k < samples.length; k++) { const q = samples[k]; low = Math.min(low, (q.y || 0) - Math.abs(q.bank || 0) * ((q.hw || 0) + PAVEMENT)); }
    coarse.push({ x: s.x, z: s.z, y: s.y || 0, hw: s.hw || 0, low }); if (Math.abs(s.y || 0) > 1e-6) flat = false;
  }
  if (shore && !flat) setCoast(samples, shore);
}

/** Whether the circuit being built is flat throughout: its ground is then one plane. */
export const terrainFlat = () => flat;

/** The blend the ground is shaped from: the road's heights within RADIUS by inverse squared distance, fading to the plain past FADE, plus the buttes (a cosine dome each). */
function blendY(x, z) {
  let sw = 0, sy = 0, dmin = Infinity, y = 0;
  for (const s of coarse) { const d2 = (s.x - x) ** 2 + (s.z - z) ** 2; if (d2 > RADIUS * RADIUS) continue; const w = 1 / (d2 + 400); sw += w; sy += w * s.y; if (d2 < dmin) dmin = d2; }
  if (sw) { const d = Math.sqrt(dmin); y = (sy / sw) * (d > FADE ? Math.max(0, (RADIUS - d) / (RADIUS - FADE)) : 1); }
  for (const [hx, hz, r, h] of hills) { const d = Math.hypot(x - hx, z - hz); if (d < r) y += h * (0.5 + 0.5 * Math.cos(Math.PI * d / r)); }
  return y;
}

/**
 * Shape the ground the circuit is drawn on: the blend's heights on a lattice of n cells a side over GROUND_SIZE (flat
 * beyond TERRAIN_REACH), each vertex near the road held under the lowest stretch of road any of its triangles can
 * reach, so the ground never comes up through the road however coarse the lattice. terrainY reads this lattice from
 * then on: what the decor stands on is what is drawn. A generator, yielding every few rows; nothing to do on a flat circuit.
 *
 * Along a coast the vertices past the road are set on the sea bed instead: the water (a flat sheet at SEA_LEVEL from
 * the coast's `shore` line out) then meets the land where the lattice's triangles cross its level, wherever they do,
 * and no ground is left above it further out. The cut stops a cell and a half short of the coast's two ends, so the
 * triangles that climb back to the uncut land there stay under the sheet: no ground below the sea's level is left dry.
 */
export function* shapeGround(n) {
  if (flat) return;
  const step = GROUND_SIZE / n, out = new Float32Array((n + 1) * (n + 1)), reach = step * 1.45 + PAVEMENT + 4;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const x = -GROUND_SIZE / 2 + i * step, z = -GROUND_SIZE / 2 + j * step;
      if (Math.abs(x) > TERRAIN_REACH || Math.abs(z) > TERRAIN_REACH) continue;
      let y = blendY(x, z);
      for (const s of coarse) { const r = reach + s.hw; if ((s.x - x) ** 2 + (s.z - z) ** 2 < r * r && s.low - 0.4 < y) y = s.low - 0.4; }
      if (coast && z > coast.z0 + step * 1.45 && z < coast.z1 - step * 1.45 && (x - xOn(coast.cut, z)) * coast.out > 0) y = SEA_BED;
      out[j * (n + 1) + i] = y;
    }
    if (j % 16 === 15) yield;
  }
  lattice = out; cells = n;
}

/**
 * The terrain's height at (x, z): the drawn ground's (shapeGround's lattice, read along the triangles track.js draws
 * it with) once it is shaped, the blend before. On a flat circuit it is 0 everywhere, at no cost.
 */
export function terrainY(x, z) {
  if (flat) return 0;
  if (!lattice) return blendY(x, z);
  const step = GROUND_SIZE / cells, fx = (x + GROUND_SIZE / 2) / step, fz = (z + GROUND_SIZE / 2) / step;
  if (fx < 0 || fz < 0 || fx >= cells || fz >= cells) return 0;
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, a = j * (cells + 1) + i;
  const y00 = lattice[a], y10 = lattice[a + 1], y01 = lattice[a + cells + 1], y11 = lattice[a + cells + 2];
  return u + v <= 1 ? y00 + (y10 - y00) * u + (y01 - y00) * v : y11 + (y01 - y11) * (1 - u) + (y10 - y11) * (1 - v);
}

/**
 * The ground's height under world point (x, z): the nearest sample's height on
 * the road and its pavement, a blend down to the terrain across the
 * embankment, the terrain beyond. 0 everywhere before a circuit is built or
 * on a flat one.
 */
export function yAt(x, z) {
  if (flat) return 0;
  let best = null, bd = Infinity;
  for (let i = 0; i < G.N; i += 2) { const s = G.samples[i]; const d = (s.x - x) ** 2 + (s.z - z) ** 2; if (d < bd) { bd = d; best = s; } }
  if (!best) return 0;
  const d = Math.sqrt(bd), edge = (best.hw ?? G.hw) + PAVEMENT, y = best.y || 0;
  if (d <= edge) return y;
  const t = terrainY(x, z);
  if (d >= edge + EMBANK) return t;
  return y + (t - y) * (d - edge) / EMBANK;
}
