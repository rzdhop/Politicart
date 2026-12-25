// Marseille's Corniche (stage 7): the back half of the lap climbs to the
// cliffs over the sea, banked and in the mistral (data.js). Along its sea
// side: the white balustrade the whole way, the Corniche's own lamps, a
// bench or two; below it the limestone rocks and umbrella pines going down
// to the sea; out on the water the Château d'If on its island and the
// Frioul islands, each one merged mesh.
//
// The sea side of a sample is the side away from the circuit's middle (the
// loop goes round Le Panier); the stretch is found from the elevation, the
// samples above 10 m on the west half, so it follows the profile in data.js.
//
// The coast itself is the ground's: along the stretch data.js calls `coast`
// the terrain past the road is cut down under the sea's level (context.js
// setCoast, shapeGround), so the embankment falls from the pavement into the
// water and the sea is flat sheets at SEA_LEVEL -- the one along the coast
// (cornicheSea) and the open sea beyond (sea). A sheet draped over the
// terrain, as the harbour's is, climbed the 18 m of the road's own relief
// here and lay across the hillside in strips. What dresses the shore (rocks,
// pines, the surf's anchors) finds the waterline by walking out from the
// road until the drawn ground goes under.
import * as THREE from '../three.js';

import { box, cyl, sph } from '../primitives.js';
import { G, disposable, getPoly, isClear } from '../state.js';
import { pick, rand } from '../util.js';
import { anchor } from './anchors.js';
import { EMBANK, K, PAVEMENT, SEA_LEVEL, atSea, coastline, terrainY } from './context.js';
import { batch, perBuild } from './life.js';
import { landmark } from './marseille-port.js';
import { bench, lampAt, treeAt } from './street.js';

/** The Corniche's samples: [first, last) indices of the high stretch on the west half, and the sea side's sign at each. */
export function cornicheSpan() {
  const N = G.N, cx = G.samples.reduce((t, s) => t + s.x, 0) / N, cz = G.samples.reduce((t, s) => t + s.z, 0) / N;
  let first = -1, last = -1;
  for (let i = 0; i < N; i++) { const s = G.samples[i]; if (s.y > 10 && s.x < cx) { if (first < 0) first = i; last = i + 1; } }
  const sea = i => { const s = G.samples[i]; return (s.x + s.sx - cx) ** 2 + (s.z + s.sz - cz) ** 2 > (s.x - s.sx - cx) ** 2 + (s.z - s.sz - cz) ** 2 ? 1 : -1; };
  return { first, last, sea };
}

const rail = () => perBuild('marseille:balustrade', () => {
  const hi = getPoly() === 'high', len = hi ? 2.1 : 6.3;
  return batch(() => {
    const g = new THREE.Group(); g.add(box(0.5, hi ? 0.25 : 0.95, len, 0xf2ede0, 0, hi ? 0.12 : 0.47, 0)); g.add(box(0.42, 0.14, len, 0xf6f1e4, 0, 1.0, 0));   // on "légers" a solid parapet
    if (hi) for (const z of [-0.7, 0, 0.7]) g.add(box(0.18, 0.75, 0.18, 0xeae4d4, 0, 0.55, z));
    return g;
  });
});
const rocks = () => perBuild('marseille:rocks', () => batch(() => { const g = new THREE.Group(); const r = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0xd9d2c0, roughness: 0.95 })); r.scale.set(1.3, 0.7, 1); r.castShadow = getPoly() === 'high'; r.receiveShadow = true; g.add(r); return g; }, { tint: true }));

/** The Corniche along its samples: balustrade, lamps and benches on the sea side, rocks and pines down the slope. World units. */
export function* corniche(scene, world) {
  const { first, last, sea } = cornicheSpan(); if (first < 0) return;
  const hi = getPoly() === 'high', step = hi ? 1 : 3, at = (s, lat) => ({ x: s.x + s.sx * lat, z: s.z + s.sz * lat, y: s.y + lat * (s.bank || 0) });
  for (let i = first; i < last; i += step) {
    const s = G.samples[i], sg = sea(i), p = at(s, sg * (s.hw + 5.7));   // on the pavement's last half metre: the ground falls away from its edge
    rail().add(p.x, p.z, { y: p.y, rotY: Math.atan2(s.tx, s.tz) });
    if ((i - first) % 24 === 12) { const l = at(s, sg * (s.hw + 5.4)); lampAt(world, l.x, l.z, 'corniche', { world: true, y: l.y, rotY: Math.atan2(sg * s.sz, -sg * s.sx) }); }   // the arm, local +x, over the road
    if ((i - first) % 60 === 30) { const b = at(s, sg * (s.hw + 4.6)); bench(world, b.x, b.z, Math.atan2(sg * s.sx, sg * s.sz), { world: true, y: b.y }); }   // facing the sea, not the road
  }
  yield;
  yield* shoreline(world);
}

/**
 * The drawn ground's height `d` metres from the road's middle along sample `s`'s side normal, on side `sg`: the
 * embankment's ribbon (track.js: a straight line from the pavement's edge down to the terrain EMBANK metres out) or
 * the terrain where it stands higher, the terrain alone past the embankment's foot. yAt blends the same two by the
 * terrain under the point, which is the sea bed half way down this slope; the shore's pieces need the surface itself.
 */
export function slopeY(s, sg, d) {
  const edge = s.hw + PAVEMENT, at = l => terrainY(s.x + s.sx * sg * l, s.z + s.sz * sg * l), t = at(d);
  if (d <= edge) return s.y + sg * d * (s.bank || 0);
  if (d >= edge + EMBANK) return t;
  const top = s.y + sg * edge * (s.bank || 0) + 0.35;
  return Math.max(t, top + (at(edge + EMBANK) - top) * (d - edge) / EMBANK);
}
/**
 * How far from the road's middle, along sample `s`'s side normal on the sea's side (`sg`), the drawn ground goes under
 * the water: walked out 1 m at a time from the pavement's edge. Null where it does not within 240 m, or does outside
 * the coast's sheet.
 */
function waterline(s, sg) {
  for (let d = s.hw + PAVEMENT + 1; d < 240; d += 1) if (slopeY(s, sg, d) < SEA_LEVEL) return atSea(s.x + s.sx * sg * d, s.z + s.sz * sg * d) ? d : null;
  return null;
}

/**
 * The shore below the Corniche, from the coast (context.js coastline): the limestone of the cliff's foot, boulders in
 * the water's edge and up the slope, umbrella pines and a few olives and oleanders on the slope where it is dry, and
 * the surf breaking on the rocks (ambient.js 'shore' anchors) at the waterline. World units.
 */
function* shoreline(world) {
  const c = coastline(); if (!c) return;
  const hi = getPoly() === 'high', N = G.N, WHITES = [0xffffff, 0xf2eee4, 0xe6e0d0, 0xd8d2c2];
  const rock = (x, z, y, scale) => rocks().add(x, z, { y, rotY: rand(0, 6.28), tiltX: rand(-0.3, 0.3), scale, color: pick(WHITES) });
  const stations = [];
  for (let i = c.first, n = 0; i < c.last; i += 4, n++) {
    const s = G.samples[i % N], sg = c.side, w = waterline(s, sg), edge = s.hw + PAVEMENT; if (w === null) { stations.push(null); continue; }
    const at = (d, along = 0) => ({ x: s.x + s.sx * sg * d + s.tx * along, z: s.z + s.sz * sg * d + s.tz * along });
    // where the slope is the embankment's (not the long fall of the uncut land at the coast's two ends), its foot is rock
    if (hi || n % 2 === 0) stations.push(w < edge + EMBANK + 30 ? { s, sg, w } : null);   // every 8 m on "détaillés", 16 m on "légers"
    // the surf, every 16 m of coast: just off the rocks, bursting high enough to be seen from the next headland
    if (n % 2 === 0) { const p = at(w + 1.5); anchor('shore', p.x, p.z, { world: true, y: SEA_LEVEL + 0.3, h: 12, r: 7, gulls: n % 16 === 0, top: s.y }); }
    // the rocks the sea breaks on, half under: a big one where the ground goes under, a smaller one just out
    if (hi || n % 2 === 0) { const p = at(w + rand(0, 3), rand(-3, 3)), k = rand(2.4, 4.6); rock(p.x, p.z, SEA_LEVEL - 0.25 * k, k); }
    if (hi) { const p = at(w + rand(4, 10), rand(-6, 6)), k = rand(1.2, 2.6); rock(p.x, p.z, SEA_LEVEL - 0.3 * k, k); }
    // up the slope, clear of the balustrade: a boulder or a tree standing on the ground as it is drawn
    for (let k = hi ? 0 : 1; k < 2; k++) {
      const d = rand(edge + 5, w - 3), y = slopeY(s, sg, d), p = at(d), r = Math.random();
      if (d < edge + 5 || y < SEA_LEVEL + 0.4 || !isClear(p.x, p.z, 9)) continue;
      if (r < 0.6 || k === 0 || y < 2.5) rock(p.x, p.z, y - 0.1, rand(1.2, 3.6));
      else treeAt(world, p.x, p.z, r < 0.88 ? 'pine' : r < 0.95 ? 'olive' : 'oleander', { world: true, y: y - 0.3 });
    }
    if (n % 40 === 39) yield;
  }
  cliff(world, stations);
  yield;
}

/**
 * The cliff's foot: a band of limestone laid over the lower slope and into the water, one faceted mesh along the
 * coast. At each station ({ s, sg, w }: a sample, the sea's side, its waterline; null breaks the band) five points
 * down the slope: where the grass gives way, two ledges standing a metre or two proud of the ground, the lip over
 * the water and a last one under it. Every point is set from the drawn slope (slopeY), so the band never dips
 * under the embankment it covers, and its last edge is under the sea's level.
 */
function cliff(world, stations) {
  const pos = [], col = [], idx = [], tint = new THREE.Color(), STONE = [0xf2ecdc, 0xe8e0cc, 0xdcd3bc, 0xfaf6ea];
  let prev = -1;
  for (const st of stations) {
    if (!st) { prev = -1; continue; }
    const { s, sg, w } = st, edge = s.hw + PAVEMENT, run = w - edge, base = pos.length / 3;
    const put = (d, y, c) => { pos.push(s.x + s.sx * sg * d, y, s.z + s.sz * sg * d); tint.set(c); col.push(tint.r, tint.g, tint.b); };
    const d0 = edge + run * rand(0.3, 0.55), d1 = edge + run * rand(0.62, 0.72), d2 = edge + run * rand(0.86, 0.95);
    put(d0, slopeY(s, sg, d0) + 0.08, 0xb9bd8c);                       // the grass thinning into the stone
    put(d1, slopeY(s, sg, d1) + rand(0.8, 2.4), pick(STONE));
    put(d2, slopeY(s, sg, d2) + rand(0.6, 2), pick(STONE));
    put(w + rand(1.5, 3.5), SEA_LEVEL + rand(0.3, 1), 0xc9bea2);      // wet
    put(w + rand(6, 9), SEA_LEVEL - 1.2, 0x9aa49a);
    if (prev >= 0) for (let k = 0; k < 4; k++) { const a = prev + k, b = base + k; if (sg < 0) idx.push(a, b, a + 1, a + 1, b, b + 1); else idx.push(a, a + 1, b, a + 1, b + 1, b); }   // facing up and out, whichever side the sea is
    prev = base;
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, disposable(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }))); m.receiveShadow = true; m.name = 'marseille:cliff'; world.add(m);
  return m;
}

/** The open sea's sheets: their uvs run one tile every 30 m east-west and every 1,320 / 45 m north-south from the sheet's own corner (seaMaterial(waterMat, 12, 45) repeats them). */
const SEA_TILE = [360, 1320];

/**
 * The sea west of the Corniche, from the harbour's mouth up past the islands,
 * in two sheets: west of the coast's own sheet (cornicheSea, which ends on
 * the line the coast calls its `edge`) and round the mouth west of the
 * harbour's own water, out to the sky dome (climate.js SKY_RADIUS round the
 * origin: nothing beyond it is ever seen). Flat at SEA_LEVEL, over the plain.
 * World units drawn for a scale-3 circuit, moved out by K with the road
 * (context.js). `material` is the sea's (seaMaterial(waterMat, 12, 45)),
 * shared with the coast's sheet so the water runs on from one to the other.
 */
export function sea(world, material) {
  const g = new THREE.Group(); g.name = 'marseille:sea';
  // the uvs scaled to each sheet's size: one texel size on both
  const w = -(coastline()?.edge ?? -(760 * K - 120 * (K - 1)));   // the inner edge: where the coast's sheet ends
  for (const [x0, x1, z0, z1] of [[-1120 * K, -w, -560 * K, 760 * K], [-1120 * K, -935 * K, -820 * K, -560 * K]]) { const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0), uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (x1 - x0) / SEA_TILE[0], uv.getY(i) * (z1 - z0) / SEA_TILE[1]); const w = new THREE.Mesh(geo, material); w.rotation.x = -Math.PI / 2; w.position.set((x0 + x1) / 2, SEA_LEVEL, (z0 + z1) / 2); w.receiveShadow = true; g.add(w); }
  world.add(g);
  return g;
}
/** A copy of the harbour's water with its own tiling (`rx` x `ry` over a sheet), drifting like it. */
export function seaMaterial(waterMat, rx, ry) {
  const m = disposable(waterMat.clone()); m.map = disposable(waterMat.map.clone()); m.map.needsUpdate = true; m.map.repeat.set(rx, ry);
  G.animated.push(dt => { m.map.offset.x += dt * 0.012; m.map.offset.y += dt * 0.006; });
  return m;
}

/**
 * A sheet of water whose height follows the ground under it (decor/context.js
 * terrainY, a little above), so the relief the road's climb spreads round it
 * never pokes through: `rows` is a list of rows of [x, z] world points, all
 * rows as long; the uvs run 0..1 over the sheet as a plane's would.
 */
export function waterSheet(world, material, rows, name) {
  const pos = [], uv = [], idx = [], R = rows.length, C = rows[0].length;
  rows.forEach((row, j) => row.forEach(([x, z], i) => { pos.push(x, Math.max(0.03, terrainY(x, z) + 0.08), z); uv.push(i / (C - 1), 1 - j / (R - 1)); }));
  // wound to face up whichever way the rows run
  const [x0, , z0] = pos.slice(0, 3), up = (pos[C * 3] - x0) * (pos[5] - z0) - (pos[C * 3 + 2] - z0) * (pos[3] - x0) < 0;
  for (let j = 0; j < R - 1; j++) for (let i = 0; i < C - 1; i++) { const a = j * C + i; if (up) idx.push(a, a + C, a + 1, a + 1, a + C, a + C + 1); else idx.push(a, a + 1, a + C, a + 1, a + C + 1, a + C); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, material); m.receiveShadow = true; m.name = name; world.add(m);
  return m;
}
/**
 * The sea below the Corniche: one flat sheet at SEA_LEVEL from the coast's shore line (context.js coastline, under the
 * embankment's top, so its inner edge is never seen) west to the open sea's (sea, the same `material` and the same
 * tiling, so no seam shows between them), in rows of constant z. The ground it lies over was cut down under it
 * (shapeGround): the waterline is where the drawn slope crosses the sheet, and nothing stands out of it further out.
 */
export function cornicheSea(world, material) {
  const c = coastline(); if (!c) return null;
  const pos = [], uv = [], idx = [], x0 = -1120 * K, z1 = 760 * K, rows = c.shore.filter((_, k) => k % 2 === 0 || k === c.shore.length - 1);
  for (const [x, z] of rows) for (const px of [x, c.edge]) { pos.push(px, SEA_LEVEL, z); uv.push((px - x0) / SEA_TILE[0], (z1 - z) / SEA_TILE[1]); }
  // z grows along the rows and x falls from the shore to the edge (or grows, on an east coast): wound to face up either way
  for (let j = 0; j < rows.length - 1; j++) { const a = j * 2; if (c.out > 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, material); m.receiveShadow = true; m.name = 'marseille:shore'; world.add(m);
  return m;
}

/** The Château d'If on its rock: the square keep and its three round towers inside a wall. World units. */
export function chateauIf(world, x, z) {
  const g = new THREE.Group(), R = 0xcfc6a8, W = 0xe0d6bc, s = getPoly() === 'high' ? 14 : 9;
  const rock = cyl(58, 70, 7, R, 0, 2, 0, s); rock.scale.z = 0.7; g.add(rock); const rock2 = sph(30, R, 26, 3, 8, s); rock2.scale.set(1.2, 0.25, 0.8); g.add(rock2);
  g.add(box(70, 6, 46, W, -4, 8, 0)); g.add(box(24, 14, 24, W, -4, 18, 0)); g.add(box(25, 1.2, 25, 0xc9b48c, -4, 25.6, 0));
  for (const [px, pz] of [[-16, -12], [-16, 12], [8, 12]]) { g.add(cyl(5, 5.4, 20, W, px, 15, pz, s)); g.add(cyl(5.6, 5.6, 1.5, 0xc9b48c, px, 25.6, pz, s)); }
  g.add(cyl(0.15, 0.15, 6, 0xdddddd, -4, 29, 0, 5)); g.add(box(2.4, 1.5, 0.1, 0x2f55c7, -2.8, 31, 0));
  g.position.set(x, 0, z); world.add(landmark(g, 'marseille:if'));
}
/** The Frioul islands: two long low rocks further out. World units. */
export function frioul(world, x, z) {
  const g = new THREE.Group(), s = getPoly() === 'high' ? 14 : 9;
  for (const [px, pz, rx, rz, h] of [[0, 0, 110, 36, 16], [-30, 140, 80, 28, 12], [40, 70, 24, 10, 6]]) { const r = sph(1, 0xcfc6a8, px, 0, pz, s); r.scale.set(rx, h, rz); r.rotation.y = 0.5; g.add(r); }
  g.position.set(x, 0, z); world.add(landmark(g, 'marseille:frioul'));
}
