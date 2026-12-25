// The street wall: a town along the road, painted (owner decision D14, PT-2).
//
// Three circuits were a road across an empty plain, most of all on "légers",
// the tier phones play (docs/reviews/R16.md § 2: on Marseille 88 % of the
// roadside had nothing tall within 120 m). This builder lines the empty
// stretches of the roadside with house fronts: a ribbon of quads standing
// just past the pavement, cut into houses 6 to 11 m wide, each taking its
// ground floor, its floors and its eave from the circuit's façade atlas
// (facade-atlas.js). A house costs 8 to 12 triangles; a whole lap a few
// thousand, in six meshes that share one material and one texture.
//
// Where it stands. On each side, at every road sample, the wall's line is
// SETBACK past the pavement. It stands there unless:
// - the point is at sea (context.js atSea), or within the crossing's street;
// - another stretch of the road, or its pavement, passes there (a hairpin,
//   two stretches side by side, the inside of a tight bend);
// - the circuit's own decor already stands within VIEW metres behind that
//   line: there is something to see there, and the wall would hide it;
// - the track's `streetwall.open` keeps the stretch open (a view that
//   matters: [from, to, side] in lap fractions, side 1, -1 or 0 for both).
// Runs shorter than MIN_RUN are dropped, and each run ends on a gable.
//
// The relief. A house's floors are horizontal; its foot goes 0.8 m under
// the lower of its two corners and its ground floor starts from the higher
// one, so a street that climbs is a row of houses that step up: Montmartre.
//
// Nothing here collides or shapes the race: a kart is held by the road's
// barrier, metres before the wall; the game server never builds it.

import * as THREE from '../three.js';

import { nightMaterial } from '../climate.js';
import { G, disposable } from '../state.js';
import { PAVEMENT, atSea, yAt } from './context.js';
import { FLOORS_M, GROUND_M, atlasLayout, facadeAtlas } from './facade-atlas.js';
import { perBuild } from './life.js';

/** The wall's distance past the pavement, the least length of a run, how far behind the line standing decor keeps it open, and the chunks a lap is cut into. */
export const SETBACK = 2.5, MIN_RUN = 14, VIEW = 42, CHUNKS = 6;
/** How bright the lit windows are at full night (the emissive map's strength). */
export const NIGHT_GLOW = 1.15;
/** A shop's awning: how far it reaches over the pavement and how much it drops; and how far a hanging sign sticks out. */
export const AWNING_OUT = 1.5, AWNING_DROP = 0.5, SIGN_OUT = 1.25;
/** How far the eave leans back and rises, and how deep a run's gable is. */
const EAVE_BACK = 0.55, EAVE_RISE = 2.1, GABLE = 7;
/** Half the crossing's street, kept open either side of it. */
const CROSSING = 50;

/** A small seeded generator: a circuit's street is the same in every race, so a player learns it. */
const lcg = seed => { let s = seed >>> 0 || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const hashOf = text => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; };

// ---------- What already stands ----------
const CELL = 4, HALF = 1400, SIDE = Math.ceil(2 * HALF / CELL);
const cellOf = (x, z) => { const i = Math.floor((x + HALF) / CELL), j = Math.floor((z + HALF) / CELL); return i < 0 || j < 0 || i >= SIDE || j >= SIDE ? -1 : j * SIDE + i; };
/**
 * The cells of a 4 m grid holding standing decor: every triangle of `world`
 * that spans more than 1.2 m in height (a wall, a trunk, a rock: not a lawn,
 * a kerb or a sheet of water) marks the cells along its edges with 1. An
 * instanced prop (a lamp, a bench, a tree: street furniture, which a house
 * front stands well behind) marks its own cell with 2 where nothing else
 * does. A generator, yielding every few meshes.
 */
function* standing(world) {
  const solid = new Uint8Array(SIDE * SIDE), v = new THREE.Vector3(), m = new THREE.Matrix4();
  const line = (ax, az, bx, bz) => { const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (CELL / 2))); for (let k = 0; k <= n; k++) { const c = cellOf(ax + (bx - ax) * k / n, az + (bz - az) * k / n); if (c >= 0) solid[c] = 1; } };
  world.updateMatrixWorld(true);
  const meshes = []; world.traverse(o => { if (o.isMesh && o.visible && o.geometry && !o.userData.flat) meshes.push(o); });
  let n = 0;
  for (const o of meshes) {
    if (++n % 40 === 0) yield;
    if (o.isInstancedMesh) { for (let k = 0; k < o.count; k++) { o.getMatrixAt(k, m); v.setFromMatrixPosition(m).applyMatrix4(o.matrixWorld); const c = cellOf(v.x, v.z); if (c >= 0 && !solid[c]) solid[c] = 2; } continue; }
    const pos = o.geometry.attributes.position; if (!pos) continue;
    const ix = o.geometry.index, p = new Float32Array(pos.count * 3);
    for (let k = 0; k < pos.count; k++) { v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld); p[k * 3] = v.x; p[k * 3 + 1] = v.y; p[k * 3 + 2] = v.z; }
    const count = ix ? ix.count : pos.count;
    for (let k = 0; k + 2 < count; k += 3) {
      const a = (ix ? ix.getX(k) : k) * 3, b = (ix ? ix.getX(k + 1) : k + 1) * 3, c = (ix ? ix.getX(k + 2) : k + 2) * 3;
      const lo = Math.min(p[a + 1], p[b + 1], p[c + 1]), hi = Math.max(p[a + 1], p[b + 1], p[c + 1]);
      if (hi - lo < 1.2) continue;
      line(p[a], p[a + 2], p[b], p[b + 2]); line(p[b], p[b + 2], p[c], p[c + 2]); line(p[c], p[c + 2], p[a], p[a + 2]);
    }
  }
  return solid;
}

/**
 * A test of whether world point (x, z) is clear of the road: more than
 * `margin` metres past the pavement of every sample. The samples are hashed
 * on a 24 m grid, so a test reads a few dozen of them.
 */
function roadClear() {
  const B = 24, cells = new Map(), key = (i, j) => i * 4096 + j;
  for (const s of G.samples) { const k = key(Math.floor(s.x / B), Math.floor(s.z / B)); let l = cells.get(k); if (!l) cells.set(k, l = []); l.push(s); }
  return (x, z, margin) => {
    const ci = Math.floor(x / B), cj = Math.floor(z / B);
    for (let i = ci - 2; i <= ci + 2; i++) for (let j = cj - 2; j <= cj + 2; j++) {
      const l = cells.get(key(i, j)); if (!l) continue;
      for (const s of l) { const r = s.hw + PAVEMENT + margin; if ((s.x - x) ** 2 + (s.z - z) ** 2 < r * r) return false; }
    }
    return true;
  };
}

// ---------- Where the wall may stand ----------
/**
 * For each side (index 0: side +1, index 1: side -1), which samples may
 * carry the wall: a Uint8Array of G.N flags, runs shorter than MIN_RUN
 * cleared. `solid` is standing()'s grid (null: nothing stands).
 */
export function wallRuns(track, layout, solid = null) {
  const N = G.N, S = G.samples, clear = roadClear(), cfg = track.streetwall || {}, out = [new Uint8Array(N), new Uint8Array(N)];
  const step = Math.hypot(S[1].x - S[0].x, S[1].z - S[0].z) || 2;
  const crossings = (layout?.features || []).filter(f => f.t === 'crossing').map(f => Math.floor(f.f * N)), near = Math.ceil(CROSSING / step);
  const isOpen = (i, sg) => (cfg.open || []).some(([from, to, side = 0]) => { const f = i / N; return (!side || side === sg) && (from <= to ? f >= from && f <= to : f >= from || f <= to); });
  for (const [k, sg] of [1, -1].entries()) {
    const ok = out[k];
    for (let i = 0; i < N; i++) {
      const s = S[i], off = s.hw + PAVEMENT + SETBACK, x = s.x + s.sx * off * sg, z = s.z + s.sz * off * sg;
      if (isOpen(i, sg) || atSea(x, z, 10)) continue;
      if (crossings.some(c => Math.min((i - c + N) % N, (c - i + N) % N) <= near)) continue;
      // the road again, at the line (its own stretch is SETBACK away: any nearer is another one, or the inside of a
      // tight bend) or just behind it (the eave leans back, and a house seen from behind must not stand on a pavement)
      let free = cellOf(x, z) >= 0 && clear(x, z, SETBACK - 0.6) && clear(x + s.sx * 4 * sg, z + s.sz * 4 * sg, 1);
      // standing decor from the pavement's edge to VIEW metres behind the line: something to see, the wall would hide it.
      // Street furniture only counts on the line itself: a lamp or a tree in front of a house is what a street looks like.
      if (free && solid) for (let d = -SETBACK; d <= VIEW; d += CELL / 2) { const c = cellOf(x + s.sx * d * sg, z + s.sz * d * sg), v = c >= 0 ? solid[c] : 0; if (v === 1 || (v === 2 && d === 0)) { free = false; break; } }
      if (free) ok[i] = 1;
    }
    // drop the short runs (the lap is a loop: start on a gap so no run wraps past the scan's end)
    const need = Math.ceil(MIN_RUN / step);
    let start = 0; while (start < N && ok[start]) start++;
    if (start === N) continue;   // the whole lap is walled on this side
    for (let n = 0, i = start; n < N;) {
      if (!ok[i % N]) { i++; n++; continue; }
      let len = 0; while (ok[(i + len) % N] && len < N) len++;
      if (len < need) for (let j = 0; j < len; j++) ok[(i + j) % N] = 0;
      i += len; n += len;
    }
  }
  return out;
}

/** This build's walled samples (wallRuns' result), for the roadside's dressing, which leaves the wall's ground alone. */
export const walled = () => perBuild('streetwall:runs', () => ({ sides: null }));
/** Whether the wall stands at sample `i` on side `sg` (1 or -1) in this build. */
export const wallAt = (i, sg) => !!walled().sides?.[sg > 0 ? 0 : 1][i];

// ---------- The geometry ----------
/** A growing set of quads sharing one material: positions, normals, uvs. */
function quads() {
  const pos = [], nor = [], uv = [], idx = [];
  /** A quad a-b-c-d (counter-clockwise seen from its front), each corner [x, y, z, u, v], with normal (nx, ny, nz). */
  const add = (a, b, c, d, nx, ny, nz) => {
    const o = pos.length / 3;
    for (const p of [a, b, c, d]) { pos.push(p[0], p[1], p[2]); nor.push(nx, ny, nz); uv.push(p[3], p[4]); }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  const mesh = material => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(disposable(g), material);
    m.name = 'streetwall'; m.castShadow = false; m.receiveShadow = false; m.renderOrder = -5;
    return m;
  };
  return { add, mesh, get count() { return idx.length / 3; } };
}

const materials = new Map();
/**
 * The one material of a style's walls: lit by the scene's three lights, no
 * shadow taken, kept for the session with its atlas. A town's has the
 * atlas' glow as its emissive map, at zero strength by day: the caller hands
 * it to the weather (climate.js nightMaterial), which raises it with the night.
 */
export function wallMaterial(styleId) {
  let m = materials.get(styleId);
  const { map, glow } = facadeAtlas(styleId);
  if (!m || m.map !== map) {
    m = new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide });
    if (glow) { m.emissiveMap = glow; m.emissive.setHex(0xffffff); m.emissiveIntensity = 0; }
    m.name = 'streetwall:' + styleId; materials.set(styleId, m);
  }
  return m;
}

/**
 * Build circuit `track`'s street walls into `world`: a generator for
 * track.js, run after the circuit's own decor is in place and before the
 * roadside is dressed. Nothing on a circuit without `streetwall` data.
 * Returns { houses, triangles, metres } (also kept in the build's walled()).
 */
export function* buildStreetWall(world, track, layout) {
  const cfg = track.streetwall, atlas = cfg && atlasLayout(cfg.style);
  if (!atlas || !G.N) return null;
  const solid = yield* standing(world);
  const sides = wallRuns(track, layout, solid); walled().sides = sides;
  yield;
  const N = G.N, S = G.samples, rnd = lcg(hashOf(track.id)), material = wallMaterial(cfg.style);
  if (material.emissiveMap) nightMaterial(material, NIGHT_GLOW);
  const [fMin, fMax] = cfg.floors || [1, 2], rows = atlas.rows, nH = atlas.houses.length;
  const chunks = Array.from({ length: CHUNKS }, () => quads());
  const stats = { houses: 0, triangles: 0, metres: 0, shops: 0 };
  const point = (i, sg) => { const s = S[i % N], off = s.hw + PAVEMENT + SETBACK; return { x: s.x + s.sx * off * sg, z: s.z + s.sz * off * sg, y: s.y || 0, i: i % N }; };

  /** One house between wall points A and B (A first along the lap), on side sg; `end` is -1 / 1 when it closes its run at A / B. Returns its top. */
  const houseAt = (A, B, sg, h, pairs, end) => {
    const q = chunks[Math.min(CHUNKS - 1, Math.floor(A.i / N * CHUNKS))], H = atlas.houses[h];
    // seen from the road, the house's left is the corner further along the lap on side +1, and the other on side -1
    const L = sg > 0 ? B : A, R = sg > 0 ? A : B;
    const dx = R.x - L.x, dz = R.z - L.z, len = Math.hypot(dx, dz) || 1;
    // the normal towards the road: perpendicular to the front, on the road's side
    let nx = -dz / len, nz = dx / len; const sm = S[A.i]; if (nx * sm.sx * sg + nz * sm.sz * sg > 0) { nx = -nx; nz = -nz; }
    const gl = yAt(L.x, L.z), gr = yAt(R.x, R.z), foot = Math.min(gl, gr, L.y, R.y) - 0.8, base = Math.max(L.y, R.y);
    const band = (y0, y1, row) => q.add([L.x, y0, L.z, H.u0, row.v0], [R.x, y0, R.z, H.u1, row.v0], [R.x, y1, R.z, H.u1, row.v1], [L.x, y1, L.z, H.u0, row.v1], nx, 0, nz);
    let top = base + GROUND_M;
    // the ground floor's row also covers the skirt down to the foot: on a slope its plinth is stretched, not its floors
    const blind = (h + stats.houses) % 3 === 2, rel = blind ? null : atlas.relief(h);
    band(foot, top, blind ? rows.ground2 : rows.ground);
    // The relief (true parallax, a few triangles from the same atlas): a shop's awning, sloping out over the
    // pavement, and a sign hanging square to the wall, which sweeps past and tells the speed.
    if (rel) {
      const A0 = rel.awning, ux = dx / len, uz = dz / len, ins = A0.inset * len, ay = top - A0.drop + 0.12;
      const lx = L.x + ux * ins, lz = L.z + uz * ins, rx = R.x - ux * ins, rz = R.z - uz * ins, ox = nx * AWNING_OUT, oz = nz * AWNING_OUT;
      q.add([lx + ox, ay - AWNING_DROP, lz + oz, A0.u0, A0.v0], [rx + ox, ay - AWNING_DROP, rz + oz, A0.u1, A0.v0], [rx, ay, rz, A0.u1, A0.v1], [lx, ay, lz, A0.u0, A0.v1], nx * 0.35, 0.94, nz * 0.35);
      const [su, sv] = rel.sign, sx = L.x + ux * (ins + 0.2), sz = L.z + uz * (ins + 0.2), sy = top - 0.75;
      q.add([sx + nx * 0.15, sy, sz + nz * 0.15, su, sv], [sx + nx * SIGN_OUT, sy, sz + nz * SIGN_OUT, su, sv], [sx + nx * SIGN_OUT, sy + 0.7, sz + nz * SIGN_OUT, su, sv], [sx + nx * 0.15, sy + 0.7, sz + nz * 0.15, su, sv], ux, 0, uz);
      stats.shops++;
    }
    for (let p = 0; p < pairs; p++) { band(top, top + FLOORS_M, p === 0 && pairs > 1 ? rows.floors2 : (h % 2 ? rows.floors2 : rows.floors)); top += FLOORS_M; }
    // the eave: leaning back from the wall's head to the ridge
    const bx = -nx * EAVE_BACK, bz = -nz * EAVE_BACK, slope = Math.hypot(EAVE_RISE, EAVE_BACK), ny = EAVE_BACK / slope, nh = EAVE_RISE / slope, ev = rows.eave;
    q.add([L.x, top, L.z, H.u0, ev.v0], [R.x, top, R.z, H.u1, ev.v0], [R.x + bx, top + EAVE_RISE, R.z + bz, H.u1, ev.v1], [L.x + bx, top + EAVE_RISE, L.z + bz, H.u0, ev.v1], nx * nh, ny, nz * nh);
    // a gable where the run ends: the bare wall turning the corner, GABLE metres deep
    if (end) {
      const C = end < 0 ? A : B, [pu, pv] = atlas.plain(h), gx = -nx * GABLE, gz = -nz * GABLE;
      // its normal looks along the front, away from the house
      const tx = (L === C ? -dx : dx) / len, tz = (L === C ? -dz : dz) / len;
      q.add([C.x, foot, C.z, pu, pv], [C.x + gx, foot, C.z + gz, pu, pv], [C.x + gx, top + EAVE_RISE, C.z + gz, pu, pv], [C.x, top + EAVE_RISE, C.z, pu, pv], tx, 0, tz);
    }
    stats.houses++; stats.metres += len;
    return top;
  };

  for (const [k, sg] of [1, -1].entries()) {
    const ok = sides[k];
    let start = 0; while (start < N && ok[start]) start++;
    const whole = start === N; if (whole) start = 0;
    for (let n = 0, i = start; n < N;) {
      if (!ok[i % N]) { i++; n++; continue; }
      let len = 0; while (ok[(i + len) % N] && len < N) len++;
      // cut the run into houses, each as near its atlas width as the samples allow
      const last = i + len - 1;
      let a = i, h = Math.floor(rnd() * nH);
      while (a < last) {
        const A = point(a, sg); let b = a + 1, B = point(b, sg);
        while (b < last && Math.hypot(B.x - A.x, B.z - A.z) < atlas.houses[h].w) { b++; B = point(b, sg); }
        // a stub left at the run's end joins this house
        if (last - b <= 1 && b < last) { b = last; B = point(b, sg); }
        const pairs = fMin + Math.floor(rnd() * (fMax - fMin + 1));
        houseAt(A, B, sg, h, pairs, whole ? 0 : a === i ? -1 : b === last ? 1 : 0);
        a = b; h = (h + 1 + Math.floor(rnd() * (nH - 1))) % nH;   // never the same front twice running
      }
      i += len; n += len;
      if (stats.houses % 40 === 0) yield;
    }
  }
  for (const q of chunks) if (q.count) { world.add(q.mesh(material)); stats.triangles += q.count; }
  walled().stats = stats;
  return stats;
}
