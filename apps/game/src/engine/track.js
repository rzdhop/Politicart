// Track construction: the road, its features and the decor around it.
//
// buildTrack samples the circuit's spline into G.samples / G.N -- each sample
// with its height `y` and `slope` from the track's elevation profile, its
// half-width `hw`, its camber `bank` and its side wind `wind` (DEC-050) -- and
// then lays down the road, the kerbs, the item boxes, the features (ramps,
// pits, dash pads, crossings, chicanes, static obstacles), the crowd and the
// circuit-specific scenery, the last from engine/decor/<id>.js on the shared
// props of engine/decor/street.js.
//
// The race's seed (DEC-049) picks the layout at the top: G.layout is the
// track's fixed skeleton plus the variant the seed drew (engine/layout.js),
// and every draw that shapes the race -- the obstacles' kinds and yaw, the
// chicanes' side, the crossings' phase, the cyclists' count, spawns and
// speeds -- comes from streams derived from the seed, so the server worker
// and every client build the same gameplay state. Static obstacles take an
// entity id at build, in layout order, so snapshots can name them; the
// counter is reset before buildTrack (race.js startField). The decor's own
// draws stay cosmetic and on Math.random.
//
// **Order matters inside this module and cannot be rearranged:** textures()
// runs first so every builder can read TEX.*, and G.samples / G.N are set
// before buildFeatures, crowdZone, grandstand and adBoard read them. The
// builders also register into G.animated, G.crowd, G.itemBoxes, G.ramps,
// G.pits, G.pads, G.crossings and G.hazards as a side effect of building,
// which is how the physics step later finds them.
import * as THREE from './three.js';

import { getCustom } from './custom.js';
import { box, canvasTexture, cone, cyl, mat, tag, textPlane } from './primitives.js';
import { buildCyclists } from './cyclists.js';
import { bakeVertexColours, disposeReplaced, finishOf, mergeByMaterial, mergeInWorld } from './geo.js';
import { chooseLayout, profileHeights } from './layout.js';
import { SALT_CYCLISTS, SALT_FEATURES, SALT_RACE, derive, makeRng } from './seed.js';
import { CFG, G, bikeLaneOf, disposable, getPoly, nextEntityId } from './state.js';
import { TEX, bakeSurface, surface, textures } from './textures.js';
import { pick, rand } from './util.js';
import { buildBallotBoxes } from './ballotbox.js';
import { buildCoins } from './coins.js';
import { EMBANK, GROUND_CELLS, GROUND_SIZE, LAYOUT_SCALE, PAVEMENT, STILL, TERRAIN_REACH, nOf, setDecorScale, setTerrain, shapeGround, still, terrainFlat, terrainY, yAt } from './decor/context.js';
import { buildAmbient } from './ambient.js';
import { buildSkyline } from './decor/skyline.js';
import { buildStreetWall } from './decor/streetwall.js';
import { crowdZones } from './decor/anchors.js';
import { BUILDERS, DECOR_SURFACES, decorIdOf, decorState, loadDecor } from './decor/index.js';
import { flushInstanced, resetInstanced } from './decor/instanced.js';
import { resetLife } from './decor/life.js';
import { dressRoadside } from './decor/roadside.js';
import { ADS, JACKETS, SKINS, adBoard, bench, crowdZone, figure, flagPole, flock, grandstand, lampAt, litterBin, sedan } from './decor/street.js';

// ---------- "Légers": still decor in fewer draws (PLAN 4.2) ----------
// The decor is built part by part, one mesh and so one draw call each: a
// plane tree is five, a figure three to seven, a parked sedan ten. On
// "légers" the pieces that never move inside themselves are folded after
// the build: every lit, untextured part takes its colour as a vertex colour
// on one shared material of the same finish, then each piece is merged into
// one mesh per material (geo.js). Same triangles, same colours, same
// finishes, so the same picture in fewer draws. A piece that moves as a
// whole (a figure that bobs, a cyclist) keeps its own transform; a crowd
// figure inside a still piece (a café's waiter) stays apart and bobs on.
// Still meshes standing alone (chimneys, roofs, rails, lamp posts) are
// merged with their neighbours of the same material, cell by cell, so the
// frustum still culls them in blocks. Builders mark what is still with
// still().
//
// "Détaillés" merges the same pieces without the bake: every part keeps its
// own material, so a piece becomes one mesh per material it uses (a cyclist's
// seventeen parts are five draws, and five more in the shadow pass), and the
// loose still meshes that share a material are merged cell by cell. Parts
// drawn blended stay apart there, sorted by depth as they were, and so do
// named sub-groups, which the game and the tests look up.
/** The side of the cells still loose meshes are merged by, in metres. */
const CELL = 60;
/**
 * Fold the still pieces (STILL) of `scene`, the merged cells going into `into`; `bake` ("légers") gives the parts their
 * colour as a vertex colour first, so parts of one finish merge whatever their colour. A generator, yielding every few
 * pieces and merged cells so a slice of the pre-build or of the stream stays short (DEC-057).
 */
function* foldStill(scene, into = scene, bake = true) {
  const marked = new Set(STILL), crowd = new Set(G.crowd.map(c => c.g)), cells = new Map(), v = new THREE.Vector3();
  const blended = c => c.isMesh && !!c.material && c.material.transparent === true;
  const keep = bake ? c => crowd.has(c) : c => crowd.has(c) || blended(c) || (!c.isMesh && !!c.name);
  const under = o => { for (let p = o.parent; p; p = p.parent) if (marked.has(p)) return true; return false; };
  scene.updateMatrixWorld(true);
  // what the fold replaces: in a streamed race the pieces were drawn unfolded first, so their geometries hold buffers to give back
  const replaced = new Set();
  let n = 0;
  for (const o of STILL) {
    if (++n % 32 === 0) yield;
    if (under(o) || !o.parent) continue;   // its marked ancestor folds it
    o.traverse(c => { if (c.geometry) replaced.add(c.geometry); });
    if (bake) bakeVertexColours(o, finishOf);
    if (!o.isMesh) { mergeByMaterial(o, keep); continue; }
    if (o.children.length || !o.visible || (!bake && blended(o))) continue;
    const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
    v.copy(g.boundingSphere.center).applyMatrix4(o.matrixWorld);
    const key = Math.floor(v.x / CELL) + ',' + Math.floor(v.z / CELL) + '|' + o.material.uuid + '|' + o.castShadow + '|' + o.receiveShadow + '|' + o.renderOrder;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(o);
  }
  n = 0;
  for (const meshes of cells.values()) {
    if (meshes.length < 2) continue;
    into.add(mergeInWorld(meshes));
    for (const m of meshes) { m.parent.remove(m); replaced.add(m.geometry); }   // the baked copy too: frames were drawn since the bake
    if (++n % 8 === 0) yield;
  }
  disposeReplaced(replaced, scene);
  STILL.length = 0;
}

// ---------- The samples' shape: width, camber, wind, bumps (DEC-050) ----------
/** A smooth 0..1..0 window over `len` samples: eased in over the first fifth and out over the last. */
const ease = (rel, len) => { const e = Math.max(1, len * 0.2); return Math.min(1, rel / e, (len - rel) / e); };
/**
 * Apply the layout's shaping features to the samples just drawn: `narrow`
 * pinches `hw` to `w`, `bank` cambers by `a` radians, `wind` pushes sideways
 * by `push` m/s, `bump` adds a hump of `h` to the height. The slopes are
 * computed after, from the final heights.
 */
function shapeSamples(samples, features, step) {
  const N = samples.length;
  for (const f of features) {
    if (!['narrow', 'bank', 'wind', 'bump'].includes(f.t)) continue;
    const i0 = Math.floor(f.f * N), len = f.len || 6;
    for (let rel = 0; rel < len; rel++) {
      const s = samples[(i0 + rel) % N], k = ease(rel + 0.5, len);
      if (f.t === 'narrow') s.hw = Math.min(s.hw, s.hw + (f.w - s.hw) * k);
      else if (f.t === 'bank') s.bank += (f.a ?? 0.1) * k;
      else if (f.t === 'wind') s.wind += (f.push ?? 3) * k;
      else if (f.t === 'bump') s.y += (f.h ?? 0.5) * Math.sin(Math.PI * (rel + 0.5) / len);
    }
  }
  for (let i = 0; i < N; i++) samples[i].slope = (samples[(i + 1) % N].y - samples[(i - 1 + N) % N].y) / (2 * step);
}

// ---------- Static obstacles (DEC-049) ----------
/** The obstacle kinds a layout may name; an obstacle without a kind draws one. */
export const OBSTACLE_KINDS = ['sedan', 'van', 'barrier', 'stall', 'bins', 'scaffold'];
/** A police (Vauban) panel on its feet, 7.8 m wide, facing +z, into group g. */
function vaubanPanel(g) {
  for (let b = -2.6; b <= 2.6; b += 2.6) { g.add(box(2.4, 0.08, 0.08, 0x9a9a9a, b, 1.05, 0)); g.add(box(2.4, 0.08, 0.08, 0x9a9a9a, b, 0.55, 0)); g.add(cyl(0.06, 0.06, 1.1, 0x9a9a9a, b - 1.2, 0.55, 0, 5)); g.add(cyl(0.06, 0.06, 1.1, 0x9a9a9a, b + 1.2, 0.55, 0, 5)); }
  g.add(box(7.8, 0.5, 0.06, 0xc8102e, 0, 0.8, 0.05));
}
/**
 * The mesh of a static obstacle of `kind` at (x, y, z) turned by `yaw`, added
 * to `scene` and marked still (the fold keeps the group, so it stays
 * removable when mown). Returns { g, r }: the group and its contact radius.
 */
function obstacleMesh(scene, kind, x, y, z, yaw, rng) {
  if (kind === 'sedan') { const g = sedan(scene, x, z, yaw, rng.pick([0x111111, 0x2b2b35, 0xf6f1e4, 0x8a2b2b, 0x1f3a93])); g.position.y = y; return { g, r: 3.0 }; }
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = yaw;
  if (kind === 'van') {
    const c = rng.pick([0xf6f1e4, 0xe0a030, 0x2a7d50, 0x9a9a92]);
    g.add(box(5.4, 2.0, 2.2, c, 0, 1.5, 0)); g.add(box(1.6, 1.3, 2.1, c, -3.1, 1.15, 0)); g.add(box(1.4, 0.5, 2.0, 0x223344, -3.0, 1.9, 0));
    [[-2.4, 1.0], [1.8, 1.0], [-2.4, -1.0], [1.8, -1.0]].forEach(p => { const w = cyl(0.42, 0.42, 0.35, 0x1a1a1a, p[0], 0.42, p[1], 10); w.rotation.x = Math.PI / 2; g.add(w); });
    scene.add(still(g)); return { g, r: 3.4 };
  }
  if (kind === 'barrier') { vaubanPanel(g); [-3, 3].forEach(b => g.add(cone(0.4, 0.9, 0xff6a00, b, 0.45, 1.4, 8))); scene.add(still(g)); return { g, r: 4.2 }; }
  if (kind === 'stall') {
    const c = rng.pick([0xc8102e, 0x1f3a93, 0x2e8b57, 0xe0a030]);
    g.add(box(4, 1.0, 2.2, 0x8b5a2b, 0, 0.5, 0)); g.add(box(4.2, 0.1, 2.4, 0xf6f1e4, 0, 1.05, 0));
    [[-1.9, -1.0], [1.9, -1.0], [-1.9, 1.0], [1.9, 1.0]].forEach(p => g.add(cyl(0.05, 0.05, 2.6, 0x555555, p[0], 1.3, p[1], 5)));
    const awn = box(4.6, 0.08, 2.8, c, 0, 2.6, 0); awn.rotation.x = 0.12; g.add(awn);
    for (let i = 0; i < 6; i++) g.add(box(0.5, 0.3, 0.5, rng.pick([0xe63946, 0xf2c14e, 0x9ad04f, 0xff7f11]), -1.5 + i * 0.6, 1.25, (i % 2 ? 0.5 : -0.5)));
    scene.add(still(g)); return { g, r: 2.8 };
  }
  if (kind === 'bins') {
    [-1.2, 0, 1.2].forEach((o, i) => { g.add(box(1.0, 1.2, 1.0, i === 1 ? 0xe0a030 : 0x3a5a3a, o, 0.6, 0)); g.add(box(1.04, 0.1, 1.04, 0x222222, o, 1.25, 0)); });
    scene.add(still(g)); return { g, r: 1.8 };
  }
  // scaffold: poles, planks on three levels, a tarpaulin at the back
  for (const px of [-2.8, 0, 2.8]) for (const pz of [-0.8, 0.8]) g.add(cyl(0.06, 0.06, 6, 0x9a9a9a, px, 3, pz, 5));
  for (const py of [2, 4, 6]) { g.add(box(6, 0.08, 1.8, 0xc9a56a, 0, py, 0)); g.add(box(6, 0.06, 0.06, 0x9a9a9a, 0, py + 0.9, -0.8)); }
  g.add(box(6, 6, 0.05, 0x2a7d50, 0, 3, -0.95)); g.add(box(6.4, 0.3, 2.0, 0xc8102e, 0, 0.15, 0));
  scene.add(still(g)); return { g, r: 3.6 };
}

// ---------- Track features: ramps, pits, dash pads, crossings, chicanes, obstacles ----------
function rampTex() { if (!TEX.ramp) { TEX.ramp = canvasTexture(256, 256, (c, w, h) => { c.fillStyle = '#f2c14e'; c.fillRect(0, 0, w, h); c.fillStyle = '#111'; for (let y = -64; y < h; y += 64) { c.beginPath(); c.moveTo(0, y); c.lineTo(w / 2, y + 40); c.lineTo(w, y); c.lineTo(w, y + 28); c.lineTo(w / 2, y + 68); c.lineTo(0, y + 28); c.closePath(); c.fill(); } }); TEX.ramp.wrapS = TEX.ramp.wrapT = THREE.RepeatWrapping; TEX.ramp.repeat.set(1, 3); } return TEX.ramp; }
function padTex() { if (!TEX.pad) { TEX.pad = canvasTexture(256, 256, (c, w, h) => { c.fillStyle = '#1f3a93'; c.fillRect(0, 0, w, h); c.fillStyle = '#f2c14e'; for (let y = 20; y < h; y += 80) { c.beginPath(); c.moveTo(20, y + 50); c.lineTo(w / 2, y); c.lineTo(w - 20, y + 50); c.lineTo(w - 20, y + 30); c.lineTo(w / 2, y - 20); c.lineTo(20, y + 30); c.closePath(); c.fill(); } }); } return TEX.pad; }
/**
 * Build the layout's features. `rng` is the features stream: it draws the
 * crossings' phase, the chicanes' first side and the obstacles' kinds and
 * yaw, in layout order, so every side gets the same race. Chicane blocks and
 * obstacles enter G.hazards with an entity id each.
 */
function buildFeatures(scene, layout, rng) {
  G.ramps = []; G.pits = []; G.pads = []; G.crossings = [];
  const N = G.N;
  for (const f of layout.features || []) {
    const i0 = Math.floor(f.f * N); const a = G.samples[i0]; const hw = a.hw;
    if (f.t === 'ramp') {
      const len = f.len || 10, h = f.h || 3.4; const b = G.samples[(i0 + len) % N]; const L = Math.hypot(b.x - a.x, b.z - a.z); const slope = Math.atan2(h, L);
      G.ramps.push({ i0, len, h, slope, L, y0: a.y });
      const g = new THREE.Group(); g.position.set((a.x + b.x) / 2, a.y, (a.z + b.z) / 2); g.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      const plank = tag(new THREE.Mesh(new THREE.BoxGeometry(hw * 2 - 1, 0.4, L / Math.cos(slope)), new THREE.MeshStandardMaterial({ map: rampTex(), roughness: 0.8 }))); plank.position.y = h / 2 - 0.1; plank.rotation.x = -slope; g.add(plank);
      [-hw + 0.5, hw - 0.5].forEach(x => { const sk = box(0.3, h, L, 0xc8102e, x, h / 2 - 0.05, 0); const sl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, L / Math.cos(slope)), mat(0xf6f1e4)); sl.position.set(x, h / 2 + 0.1, 0); sl.rotation.x = -slope; g.add(sl); g.add(sk); });
      g.add(box(hw * 2 - 1, h, 0.5, 0xc8102e, 0, h / 2, L / 2 - 0.25)); scene.add(still(g));
    } else if (f.t === 'pit') {
      const len = f.len || 9; const b = G.samples[(i0 + len) % N]; const L = Math.hypot(b.x - a.x, b.z - a.z); G.pits.push({ i0, len, kind: f.kind });
      const g = new THREE.Group(); g.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); g.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      if (f.kind === 'water') { const w = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2 + 1, L), disposable(new THREE.MeshStandardMaterial({ map: TEX.water, normalMap: surface('water').normalMap, roughness: 0.15, metalness: 0.3 }))); w.rotation.x = -Math.PI / 2; w.position.y = 0.12; g.add(w); [-hw - 0.3, hw + 0.3].forEach(x => g.add(box(0.6, 0.5, L, 0xd9cfb8, x, 0.25, 0))); G.animated.push(dt => { w.material.map.offset.y += dt * 0.05; }); }
      else if (f.kind === 'works') { const t = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, L), mat(0x4a3b2a)); t.rotation.x = -Math.PI / 2; t.position.y = 0.09; g.add(t); for (let z = -L / 2 + 1; z < L / 2; z += 3) { [-hw + 1, hw - 1].forEach(x => { g.add(cone(0.45, 1.1, 0xff6a00, x, 0.55, z, 8)); g.add(box(0.9, 0.06, 0.9, 0x222222, x, 0.06, z)); }); } g.add(box(hw * 2, 0.4, 0.4, 0xe0a030, 0, 0.5, -L / 2)); const sg = textPlane(4, 1.2, 'TRAVAUX', '#f2c14e', '#111', 90); sg.position.set(hw + 2.4, 2.4, -L / 2 - 1); g.add(sg); g.add(cyl(0.06, 0.06, 2, 0x555555, hw + 2.4, 1, -L / 2 - 1, 5)); for (let i = 0; i < 3; i++) { const wk = figure(0xff6a00, pick(SKINS), null); wk.position.set(rand(-4, 4), 0, rand(-L / 2 + 2, L / 2 - 2)); wk.rotation.y = rand(0, 6); g.add(wk); G.crowd.push({ g: wk, ph: rand(0, 6), amp: 0.08, base: 0 }); } }
      else if (f.kind === 'manif') { for (let i = 0; i < 16; i++) { const m = figure(pick(JACKETS), pick(SKINS), i % 3 === 0 ? 'sign' : i % 4 === 1 ? 'flag' : null); m.position.set(rand(-hw + 1.5, hw - 1.5), 0, rand(-L / 2 + 1.5, L / 2 - 1.5)); m.rotation.y = rand(0, 6); g.add(m); G.crowd.push({ g: m, ph: rand(0, 6), amp: 0.3, base: 0 }); } const ban = textPlane(hw * 2 - 2, 1.4, 'TOUS EN GRÈVE', '#c8102e', '#fff', 80); ban.position.set(0, 2.6, 0); ban.rotation.y = Math.PI; g.add(ban);   /* turned to be read by the karts that arrive, like the finish banner */ [-hw + 1, hw - 1].forEach(x => g.add(cyl(0.06, 0.06, 3.2, 0x8b5a2b, x, 1.6, 0, 5))); }
      scene.add(still(g));   // its figures are the crowd's and bob on (foldStill)
    } else if (f.t === 'pad') {
      G.pads.push({ i0, len: 3 }); const b = G.samples[(i0 + 3) % N]; const L = Math.hypot(b.x - a.x, b.z - a.z);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2 - 2, L), new THREE.MeshBasicMaterial({ map: padTex() })); p.rotation.x = -Math.PI / 2;
      const holder = new THREE.Group(); holder.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.09, (a.z + b.z) / 2); holder.rotation.y = Math.atan2(b.x - a.x, b.z - a.z); holder.add(p); scene.add(holder);
      G.pads[G.pads.length - 1].mesh = p;   // the pad's own material breathes and flashes (vfx.js)
    } else if (f.t === 'crossing') {
      const yaw = Math.atan2(a.sx, a.sz); const car = sedan(scene, a.x, a.z, yaw, f.color || 0x111111, f.taxi); car.position.y = a.y;
      const street = new THREE.Mesh(new THREE.PlaneGeometry(14, 90), new THREE.MeshStandardMaterial({ map: TEX.asphalt, roughness: 1 })); street.rotation.x = -Math.PI / 2; const sh = new THREE.Group(); sh.position.set(a.x, a.y + 0.04, a.z); sh.rotation.y = yaw; sh.add(street); scene.add(sh);
      const sg = textPlane(3, 1, 'PRIORITÉ', '#fff', '#c8102e', 90); sg.position.set(a.x + a.sx * (hw + 2.5) + a.tx * 6, a.y + 2.4, a.z + a.sz * (hw + 2.5) + a.tz * 6); sg.rotation.y = Math.atan2(-a.tx, -a.tz); scene.add(sg);
      G.crossings.push({ s: a, mesh: car, t: rng.rand(0, 20), range: 40, speed: f.speed || 14 });
    } else if (f.t === 'chicane') {
      // two blocks per gate, so each gate still closes two thirds of the road whatever its width; the first gate's side is the seed's
      const first = f.side ?? rng.pick([1, -1]);
      // The two blocks of a gate are one wall: each knows its mate, and the contact treats the pair as a single
      // capsule (items.js obstacleCore), so there is no notch between two overlapping circles for a kart to wedge in.
      for (let j = 0; j < (f.n || 3); j++) { const gate = []; for (const off of [0.27, 0.67]) { const s = G.samples[(i0 + j * 9) % N]; const lat = (j % 2 ? -first : first) * (s.hw - s.hw * off); const x = s.x + s.sx * lat, z = s.z + s.sz * lat; const yaw = Math.atan2(s.tx, s.tz); const g = new THREE.Group(); g.position.set(x, s.y + lat * s.bank, z); g.rotation.y = yaw;
        if (f.kind === 'hedge') { g.add(box(7, 2.6, 2.4, 0x2f6b3a, 0, 1.3, 0)); g.add(box(7.2, 0.3, 2.6, 0x3a7f45, 0, 2.7, 0)); g.add(cone(1.0, 2.2, 0x2f6b3a, 0, 3.9, 0, 12)); }
        else { vaubanPanel(g); [-3, 3].forEach(b => g.add(cone(0.4, 0.9, 0xff6a00, b, 0.45, 1.6, 8))); const gd = figure(0x1f2a5e, pick(SKINS), null); gd.position.set(3.2, 0, -1.2); g.add(gd); }
        const h = { id: nextEntityId(), type: 'obstacle', kind: f.kind === 'hedge' ? 'hedge' : 'vauban', x, z, y: g.position.y, mesh: g, life: 1e9, r: f.kind === 'hedge' ? 4.3 : 4.2, stun: 0, owner: null, team: null };
        scene.add(still(g)); G.hazards.push(h); gate.push(h);
      } gate[0].mate = gate[1]; gate[1].mate = gate[0]; }
    } else if (f.t === 'obstacle') {
      const kind = OBSTACLE_KINDS.includes(f.kind) ? f.kind : rng.pick(OBSTACLE_KINDS);
      const lat = f.lat ?? 0, x = a.x + a.sx * lat, z = a.z + a.sz * lat, y = a.y + lat * a.bank;
      const along = Math.atan2(a.tx, a.tz); const yaw = f.yaw ?? (kind === 'sedan' || kind === 'van' ? along + rng.rand(-0.25, 0.25) : along + Math.PI / 2 + rng.rand(-0.3, 0.3));
      const { g, r } = obstacleMesh(scene, kind, x, y, z, yaw, rng);
      G.hazards.push({ id: nextEntityId(), type: 'obstacle', kind, x, z, y, mesh: g, life: 1e9, r, stun: 0, owner: null, team: null });
    } else if (f.t === 'wind') {
      // the mistral zone is announced: a sign and a flag pole at its start, on the right
      const sg = textPlane(3.6, 1, 'VENT VIOLENT', '#111', '#f2c14e', 90); sg.position.set(a.x + a.sx * (hw + 2.4), a.y + 2.4, a.z + a.sz * (hw + 2.4)); sg.rotation.y = Math.atan2(-a.tx, -a.tz); scene.add(sg);
      scene.add(cyl(0.06, 0.06, 2, 0x555555, a.x + a.sx * (hw + 2.4), a.y + 1, a.z + a.sz * (hw + 2.4), 5));
      flagPole(scene, a.x + a.sx * (hw + 4), a.z + a.sz * (hw + 4), [0x2f55c7, 0xffffff, 0xe63946], 9, a.y);
    } else if (f.t === 'narrow') {
      const sg = textPlane(3.6, 1, 'VOIE RÉTRÉCIE', '#fff', '#c8102e', 90); sg.position.set(a.x + a.sx * (hw + 2.4), a.y + 2.4, a.z + a.sz * (hw + 2.4)); sg.rotation.y = Math.atan2(-a.tx, -a.tz); scene.add(sg);
      scene.add(cyl(0.06, 0.06, 2, 0x555555, a.x + a.sx * (hw + 2.4), a.y + 1, a.z + a.sz * (hw + 2.4), 5));
    }
  }
}
// ---------- The road's ribbons, in chunks ----------
// The road, its kerbs, kerb stones, pavements, barrier walls, bike lane and embankments are ribbons that run the whole
// lap. Drawn as one mesh each, their bounds hold the whole circuit and the frustum never drops them: half of what
// "légers" sent to the GPU was road behind the camera. Each ribbon is still computed over the whole lap (so its
// vertices, and the normals averaged across its length, are what they always were), then cut every RIBBON_CHUNK
// samples; the pieces of a chunk that share a material are drawn by one mesh, in the order they were laid.
/**
 * How many samples of the lap a chunk of the ribbons covers: about 380 m of road, 9 to 14 chunks a lap. Measured on five
 * views of each circuit: against 320, four to seven thousand fewer triangles a frame; against 128, four to nine fewer
 * draws for one to six thousand more triangles.
 */
export const RIBBON_CHUNK = 192;
/** How many chunks' length the thin ribbons (the bike lane and its dashes, a few thousand triangles a lap) are cut by: a draw call costs more than their triangles. */
export const RIBBON_THIN = 4;
/**
 * A collector for lap-long ribbons. `lay(kind, geometry, material, perQuad, { first, quads, span })` takes a ribbon whose
 * `quads` quads (two indexed triangles each, from quad `first` of the index) each start `perQuad` samples after the
 * one before; `flush(scene, N)` cuts what was laid into chunks of the lap's N samples (`span` chunks long for the
 * material's ribbons, 1 unless the first laid on it says otherwise) and adds one mesh per material
 * and chunk (named `ribbon:<kind>` after the first ribbon laid on the material, receiving shadows as the ribbons
 * did), with its own bounding sphere, listed in scene.userData.ribbons. The lap-long geometries are dropped, never drawn.
 */
function ribbonChunks() {
  const byMaterial = new Map();
  const lay = (kind, geometry, material, perQuad, { first = 0, quads = geometry.index.count / 6 - first, span = 1 } = {}) => {
    if (!byMaterial.has(material)) byMaterial.set(material, { kind, span, parts: [] });
    byMaterial.get(material).parts.push({ geometry, perQuad, first, quads });
  };
  const flush = (scene, N) => {
    for (const [material, { kind, span, parts }] of byMaterial) {
      const C = Math.max(1, Math.round(N / (RIBBON_CHUNK * span)));
      const names = Object.keys(parts[0].geometry.attributes);
      for (let c = 0; c < C; c++) {
        const from = Math.floor(c * N / C), to = Math.floor((c + 1) * N / C);
        const arrays = Object.fromEntries(names.map(n => [n, []])), index = [];
        let verts = 0;
        for (const { geometry, perQuad, first, quads } of parts) {
          const ix = geometry.index.array, seen = new Map();
          for (let q = Math.ceil(from / perQuad); q < quads && q * perQuad < to; q++) {
            for (let k = (first + q) * 6; k < (first + q) * 6 + 6; k++) {
              let v = seen.get(ix[k]);
              if (v === undefined) {
                v = verts++; seen.set(ix[k], v);
                for (const n of names) { const a = geometry.attributes[n]; for (let j = 0; j < a.itemSize; j++) arrays[n].push(a.array[ix[k] * a.itemSize + j]); }
              }
              index.push(v);
            }
          }
        }
        if (!index.length) continue;
        const g = new THREE.BufferGeometry();
        for (const n of names) g.setAttribute(n, new THREE.Float32BufferAttribute(arrays[n], parts[0].geometry.attributes[n].itemSize));
        g.setIndex(index); g.computeBoundingSphere();
        const m = new THREE.Mesh(g, material); m.name = 'ribbon:' + kind; m.receiveShadow = true; m.userData.chunk = c; scene.add(m);
        (scene.userData.ribbons || (scene.userData.ribbons = [])).push(m);   // for the far culling (race.js cullRibbons)
      }
    }
    byMaterial.clear();
  };
  return { lay, flush };
}

// ---------- Bike lane ----------
// A green painted lane along the right-hand edge of the road, behind a dashed
// white line, with a cycle pictogram every so often. Its offsets follow the
// road's width sample by sample (bikeLaneOf). The cyclists who use it (and
// leave it whenever they like) live in cyclists.js.
function bikeTex() {
  if (!TEX.bike) {
    TEX.bike = canvasTexture(128, 128, (c, w, h) => {
      c.strokeStyle = '#f6f1e4'; c.lineWidth = 7; c.lineCap = 'round';
      [[34, 84], [94, 84]].forEach(([x, y]) => { c.beginPath(); c.arc(x, y, 20, 0, 7); c.stroke(); });
      c.beginPath(); c.moveTo(34, 84); c.lineTo(58, 52); c.lineTo(86, 52); c.lineTo(94, 84); c.moveTo(58, 52); c.lineTo(64, 84); c.lineTo(34, 84); c.moveTo(86, 52); c.lineTo(82, 38); c.lineTo(94, 38); c.moveTo(52, 44); c.lineTo(66, 44); c.stroke();
    });
  }
  return TEX.bike;
}
/** The height of the road's surface at lateral offset `lat` of sample s: its own height plus the camber. */
const roadY = (s, lat) => s.y + lat * s.bank;
/**
 * How far a decal laid on the road must be lifted at sample `i` so the road does not cut through it where the camber
 * changes: there the road's quads are twisted, a quad as wide as the road and a narrow one inside it are split along
 * different diagonals, and their surfaces part by up to half the road's width times the change of camber (the cobbles
 * that poked through the bike lane in Montmartre's banked sections). Zero wherever the camber is constant.
 */
function twistLift(samples, i, step = 1) {
  const N = samples.length, b = j => samples[((j % N) + N) % N].bank || 0;
  return 0.6 * samples[i % N].hw * Math.max(Math.abs(b(i + step) - b(i)), Math.abs(b(i) - b(i - step)));
}
function bikeLane(scene, track, strip, ribbons) {
  const N = G.N, lane = bikeLaneOf(0);   // offsets relative to the sample's own half-width
  strip(lane.inner, lane.outer, 0.062, 0.062, 0, 1, 0x2a7d50, 0x2a7d50, 0.95);                    // the green lane
  // dashed separation line: one dash every four samples
  const pos = [], ix = [];
  for (let i = 0; i < N; i += 4) {
    const a = G.samples[i], b = G.samples[(i + 2) % N]; const n = pos.length / 3;
    for (const [s, j] of [[a, i], [b, i + 2]]) for (const l of [s.hw + lane.inner - 0.15, s.hw + lane.inner + 0.15]) pos.push(s.x + s.sx * l, roadY(s, l) + 0.066 + twistLift(G.samples, j, 2), s.z + s.sz * l);
    ix.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals();
  ribbons.lay('dashes', g, new THREE.MeshBasicMaterial({ color: 0xf6f1e4, side: THREE.DoubleSide }), 4, { span: RIBBON_THIN });
  // pictograms, pointing the way the lane runs
  for (let i = 20; i < N; i += 70) {
    const s = G.samples[i]; const mid = s.hw + (lane.inner + lane.outer) / 2; const p = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ map: bikeTex(), transparent: true }));
    p.rotation.x = -Math.PI / 2; p.rotation.z = Math.PI / 2;
    const h = new THREE.Group(); h.position.set(s.x + s.sx * mid, roadY(s, mid) + 0.07, s.z + s.sz * mid); h.rotation.y = Math.atan2(s.tx, s.tz); h.add(p); scene.add(h);
  }
}

// ---------- Track construction ----------
/** The ground texture's tile, in metres (montmartre-props.js grassMat tiles the butte alike). */
const GRASS_TILE = 3200 / 280;
/** The circuit scale CFG.samples was sized for: a lap drawn at that scale has CFG.samples samples, about 2 m apart. */
export const SAMPLES_SCALE = LAYOUT_SCALE;
/** How many samples a lap of `track` has: CFG.samples grown with its scale, so the spacing stays about 2 m (DEC-061). */
export const samplesOf = track => Math.round(CFG.samples * (track.scale || 1) / SAMPLES_SCALE);

/**
 * Build circuit `track` into `scene`: every phase of buildTrackPhases at once, `opts` as there ({ fold, seed }).
 * With its decor (the default) the circuit's decor must be registered already (decor/all.js): nothing here can wait.
 */
export function buildTrack(scene, track, opts = {}) {
  for (const phase of buildTrackPhases(scene, track, opts)) if (phase === DECOR_WAIT) throw decorNotLoaded(track);
}

/**
 * What buildTrackPhases yields, instead of a phase's name, while the
 * circuit's decor chunk is on its way (decor/index.js loadDecor): nothing was
 * built, and asking again before a frame has passed would build nothing
 * either. A caller that spreads the build over frames stops its slice there;
 * one that builds in a single call cannot wait and throws decorNotLoaded.
 */
export const DECOR_WAIT = 'decor-wait';
/** The error of a synchronous build whose circuit's decor was never registered. */
export const decorNotLoaded = track => new Error(`The decor of circuit "${decorIdOf(track)}" is not loaded: import engine/decor/all.js before building a whole circuit at once, or build it over frames.`);

/**
 * The names of buildTrack's phases, in order: what buildTrackPhases yields
 * after each. The pre-build (prebuild.js) runs them one or a few per frame.
 */
export const TRACK_PHASES = Object.freeze(['textures', 'road', 'strips', 'furniture', 'features', 'cyclists', 'decor', 'fold']);
/** The phase after which a circuit can be raced on: only cosmetic decor is built past its yield. */
export const PLAYABLE = TRACK_PHASES[5];
/**
 * Inside a heavy phase the generator also yields, under that phase's name,
 * every SLICE_SAMPLES samples and every SLICE_CHILDREN decor pieces spread
 * (and wherever a circuit's builder yields), so one slice of the pre-build
 * stays a few milliseconds and never stalls the circuits screen.
 */
const SLICE_SAMPLES = 256, SLICE_CHILDREN = 48;

/**
 * buildTrack as a generator: the same statements in the same order, with a
 * yield between phases (named as TRACK_PHASES; a heavy phase yields its own
 * name several times), so the pre-build can spread the work over frames
 * while the player is still choosing (DEC-055). `fold` folds the still decor
 * into fewer draws (foldStill): true bakes and merges it (the default on
 * "légers"), 'merge' merges it material by material (the default on
 * "détaillés"), false leaves every part its own mesh.
 * `seed` is the race's (DEC-049): it picks the layout and seeds every draw
 * that shapes the race; 0 by default, so a bare build is deterministic. The
 * output is the build's, phase by phase or all at once: no seeded or random
 * draw, no registration into G moves. Between two phases the scene is half
 * built and G's samples, layout, crowd, hazards and the rest are the ones
 * this build is filling: the caller owns G meanwhile (prebuild.js swaps the
 * fields in and out around every slice).
 */
export function* buildTrackPhases(scene, track, { fold = getPoly() === 'low' ? true : 'merge', seed = 0, decor: withDecor = true } = {}) {
  textures(); STILL.length = 0; resetInstanced();
  const layout = chooseLayout(track, seed);
  G.seed = seed >>> 0; G.layout = layout; G.rng = makeRng(derive(seed, SALT_RACE)); G.hw = track.roadHalfWidth ?? CFG.roadHalfWidth;
  // The surfaces are computed pixel by pixel, the largest share of a build: the road's and the ground's now, the decor's
  // own with the decor, so a streamed race does not wait for walls it cannot see yet. Baked ahead, a few rows a step.
  const playSurfaces = [roadKindOf(track), track.gravel ? 'gravel' : 'grass'];
  for (const kind of playSurfaces) for (const _ of bakeSurface(kind)) yield TRACK_PHASES[0];
  yield TRACK_PHASES[0];
  // The circuit is drawn at track.scale; the sample count grows with it
  // (CFG.samples at SAMPLES_SCALE) so the samples stay about 2 m apart and
  // every distance counted in samples (feature lengths, ramps, pits, AI
  // look-ahead, power offsets) keeps its meaning on the long lap (DEC-061).
  const S = track.scale || 1; setDecorScale(S);
  const pts = track.points.map(p => new THREE.Vector3(p[0] * S, 0, p[1] * S));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
  curve.arcLengthDivisions = Math.round(2000 * S / SAMPLES_SCALE);
  const N = samplesOf(track), samples = [], heights = profileHeights(track.profile, N);
  for (let i = 0; i < N; i++) {
    const u = i / N; const p = curve.getPointAt(u); const t = curve.getTangentAt(u).normalize(); samples.push({ x: p.x, z: p.z, y: heights[i], tx: t.x, tz: t.z, sx: -t.z, sz: t.x, hw: G.hw, bank: 0, wind: 0, slope: 0 });
    if (i % SLICE_SAMPLES === SLICE_SAMPLES - 1) yield TRACK_PHASES[1];
  }
  const total = curve.getLength(), step = total / N;
  shapeSamples(samples, layout.features, step);
  G.samples = samples; G.N = N; G.trackLength = total;
  setTerrain(samples, (track.hills || []).map(([x, z, r, h]) => [x * S, z * S, r, h]), track.coast ? { ...track.coast, edge: track.coast.edge * S } : null);

  // road surface (asphalt, gravel or cobbles; the texture tiles every `period` metres), as wide as each sample says, with its relief and wear maps
  const roadSurf = surface(roadKindOf(track)), roadTex = roadSurf.map, period = track.gravel ? 10 : track.cobble ? 8 : 20;
  // "légers" draws the plain ribbons (road, kerb stone, pavement, lane, embankment) on every other sample: 3.4 m apart, a few
  // centimetres off on the tightest curve; the striped ones keep every sample so their stripes stay crisp; physics keeps them all
  const RS = getPoly() === 'low' && N % 2 === 0 ? 2 : 1;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= N; i += RS) { const s = samples[i % N]; const v = (i * step) / period; pos.push(s.x + s.sx * s.hw, roadY(s, s.hw) + 0.05, s.z + s.sz * s.hw, s.x - s.sx * s.hw, roadY(s, -s.hw) + 0.05, s.z - s.sz * s.hw); uv.push(0, v, 1, v); }
  for (let i = 0; i < N / RS; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); rg.setIndex(idx); rg.computeVertexNormals();
  // the cobbles are tinted down: the pale stones would otherwise wash out next to the pavement
  const ribbons = ribbonChunks();
  const roadMat = disposable(new THREE.MeshStandardMaterial({ map: roadTex, normalMap: roadSurf.normalMap, roughnessMap: roadSurf.roughnessMap, color: track.cobble ? 0x8f8a82 : 0xffffff, roughness: 0.95, side: THREE.DoubleSide }));
  G.wetMats.push({ mat: roadMat, color: roadMat.color.getHex(), roughness: roadMat.roughness });   // the rain darkens and smooths it (climate.js updateWeather)
  ribbons.lay('road', rg, roadMat, RS);
  ribbons.flush(scene, N);
  yield TRACK_PHASES[1];

  // A ribbon beside the road: `inner` and `outer` are lateral offsets from the sample's edge (its hw), y0 and y1 heights over the road's surface there.
  // The strips differ by their vertex colours and by one roughness value: one material per roughness, so the strips of a chunk are one draw.
  const stripMats = new Map(), stripMat = rough => stripMats.get(rough) || stripMats.set(rough, disposable(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: rough }))).get(rough);
  function strip(inner, outer, y0, y1, period, sideSign, c1, c2, rough) {
    const p = [], col = [], ix = [], st = period ? 1 : RS; const A = new THREE.Color(c1), B = new THREE.Color(c2);
    for (let i = 0; i <= N; i += st) { const s = samples[i % N]; const c = period ? (Math.floor(i / period) % 2 === 0 ? A : B) : A; const li = (s.hw + inner) * sideSign, lo = (s.hw + outer) * sideSign, up = rough ? twistLift(samples, i, st) : 0; p.push(s.x + s.sx * li, roadY(s, li) + y0 + up, s.z + s.sz * li, s.x + s.sx * lo, roadY(s, lo) + y1 + up, s.z + s.sz * lo); col.push(c.r, c.g, c.b, c.r, c.g, c.b); }
    for (let i = 0; i < N / st; i++) { const a = i * 2; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(ix); g.computeVertexNormals();
    ribbons.lay(rough ? 'lane' : 'strips', g, stripMat(rough || 0.9), st, { span: rough ? RIBBON_THIN : 1 });
  }
  for (const sg of [1, -1]) {
    strip(-1.1, 0, 0.07, 0.07, 4, sg, track.kerb[0], track.kerb[1]);                  // kerb stripes
    strip(0, 0.8, 0.07, 0.35, 0, sg, track.pavement, track.pavement);                 // kerb stone
    strip(0.8, PAVEMENT, 0.35, 0.35, 0, sg, track.pavement, track.pavement);          // pavement
    strip(0.8, 0.8, 0.35, 1.25, 6, sg, track.kerb[0], 0xf6f1e4);                      // barrier wall
    yield TRACK_PHASES[2];
  }
  bikeLane(scene, track, strip, ribbons);
  ribbons.flush(scene, N);
  yield TRACK_PHASES[2];

  // start line + gantry
  const s0 = samples[0]; const yaw = Math.atan2(s0.tx, s0.tz), hw0 = s0.hw;
  const checker = canvasTexture(128, 32, (c) => { for (let x = 0; x < 8; x++) for (let y = 0; y < 2; y++) { c.fillStyle = (x + y) % 2 ? '#111' : '#fff'; c.fillRect(x * 16, y * 16, 16, 16); } });
  const lineHolder = new THREE.Group(); lineHolder.position.set(s0.x, s0.y + 0.08, s0.z); lineHolder.rotation.y = yaw; const lineMesh = new THREE.Mesh(new THREE.PlaneGeometry(hw0 * 2, 3), disposable(new THREE.MeshBasicMaterial({ map: disposable(checker) }))); lineMesh.rotation.x = -Math.PI / 2; lineHolder.add(lineMesh); scene.add(lineHolder);
  const gantry = new THREE.Group(); gantry.position.set(s0.x, s0.y, s0.z); gantry.rotation.y = yaw;
  gantry.add(cyl(0.35, 0.35, 9, 0xdddddd, hw0 + 1.6, 4.5, 0, 8)); gantry.add(cyl(0.35, 0.35, 9, 0xdddddd, -hw0 - 1.6, 4.5, 0, 8));
  const banner = canvasTexture(1024, 160, (c, w, h) => { c.fillStyle = '#1f3a93'; c.fillRect(0, 0, w / 3, h); c.fillStyle = '#fffaf0'; c.fillRect(w / 3, 0, w / 3, h); c.fillStyle = '#c8102e'; c.fillRect(2 * w / 3, 0, w / 3, h); c.fillStyle = '#0c1230'; c.font = 'bold 96px sans-serif'; c.textAlign = 'center'; c.fillText('DÉPART · ARRIVÉE', w / 2, 112); });
  const bm = new THREE.Mesh(new THREE.PlaneGeometry(hw0 * 2 + 3.2, 3), disposable(new THREE.MeshBasicMaterial({ map: disposable(banner), side: THREE.DoubleSide }))); bm.position.set(0, 8, 0); bm.rotation.y = Math.PI; gantry.add(bm); scene.add(still(gantry));   // the banner is turned to face the karts that arrive: a plane's front looks down the road, and its back reads mirrored

  // ground: a plain that follows the road's relief around it (decor/context.js terrainY), flat on a flat circuit;
  // the map cloned for its own repeat (the normal map follows it: one uvTransform in r128), none of it on "légers"
  const gs = surface(track.gravel ? 'gravel' : 'grass'), gt = disposable(gs.map.clone()); gt.needsUpdate = true; gt.repeat.set(GROUND_SIZE / GRASS_TILE, GROUND_SIZE / GRASS_TILE);
  const ground = { mesh: null };
  for (const _ of groundMesh(gt, gs.normalMap, ground)) yield TRACK_PHASES[2];
  scene.add(ground.mesh);
  // the plain's lowest point and its half-side: what the ribbons' far culling needs to know there is ground behind a chunk (race.js cullRibbons)
  ground.mesh.geometry.computeBoundingBox(); scene.userData.ground = { y: ground.mesh.geometry.boundingBox.min.y, half: GROUND_SIZE / 2 };
  embankment(ribbons, samples, track.ground, RS);   // after the ground: its foot stands on the lattice just shaped
  ribbons.flush(scene, N);
  yield TRACK_PHASES[2];

  // item boxes: rows of 4 glass urnes across the road (ballotbox.js, four instanced draws), four rows unless the track lists more;
  // then the politicoins in lines between the rows (coins.js, one draw), from the race seed
  const boxRows = track.boxRows || [0.18, 0.42, 0.66, 0.88], spots = [];
  boxRows.forEach(f => { const s = samples[Math.floor(f * N)]; const sp = s.hw * 0.4; [-1.5, -0.5, 0.5, 1.5].forEach(o => spots.push({ x: s.x + s.sx * o * sp, y: roadY(s, o * sp), z: s.z + s.sz * o * sp })); });
  buildBallotBoxes(scene, spots);
  buildCoins(scene, samples, boxRows, seed);

  // Everything from here on that is only ever seen goes into one group, `world`, so the race can tell the decor from
  // what it plays on or with: the stream primes what lands in it (prebuild.js) and the far culling hides its pieces
  // (race.js cullDecor). The group stays at the origin, unscaled, so a piece in it stands where it would in the scene.
  const world = new THREE.Group(); world.name = 'decor-world'; scene.add(world); scene.userData.world = world;
  // shared street furniture: lamps, ad boards, crowd zones, grandstand, benches, pigeons
  if (withDecor) for (const _ of furnish(world, track, layout)) yield TRACK_PHASES[3];
  yield TRACK_PHASES[3];

  buildFeatures(scene, layout, makeRng(derive(seed, SALT_FEATURES)));
  yield TRACK_PHASES[4];
  buildCyclists(scene, makeRng(derive(seed, SALT_CYCLISTS)), layout.cyclists);
  for (const c of G.cyclists) still(c.mesh);   // a rider moves and falls as a whole
  // The circuit is PLAYABLE from here: the road, the urnes, the coins, the features and the riders are in, and what
  // follows is only ever seen. A streamed race starts now and builds the rest in its frames (prebuild.js streamFrame);
  // the game server stops here (`decor: false`), as nothing below shapes the race.
  yield PLAYABLE;
  if (!withDecor) { STILL.length = 0; return; }
  // The circuit's own decor is a chunk of its own, fetched on demand (decor/index.js): asked for here at the latest
  // (the pre-build asks as soon as the circuit is chosen), and waited for a frame at a time. If it cannot be had
  // (offline, a chunk gone after a deployment) the circuit keeps its road, its furniture and its roadside, undressed.
  const decorId = decorIdOf(track);
  while (decorState(decorId) !== 'ready' && decorState(decorId) !== 'failed') { loadDecor(decorId); yield DECOR_WAIT; }
  for (const kind of surfacesOf(track)) if (!playSurfaces.includes(kind)) for (const _ of bakeSurface(kind)) yield TRACK_PHASES[6];
  // themed decor, laid out at scale 1 and then spread out to the circuit's scale
  const decor = new THREE.Group();
  const themed = BUILDERS[decorId]?.(decor, world);
  if (themed && typeof themed.next === 'function') for (const _ of themed) yield TRACK_PHASES[6];   // a generator builder yields between its sections
  for (const _ of spreadDecor(decor, world, S)) yield TRACK_PHASES[6];
  for (const _ of flushInstanced(world)) yield TRACK_PHASES[6];   // the repeated props' batches, placed like small decor (decor/instanced.js)
  // the street walls: painted house fronts along the stretches the circuit's own decor left empty (decor/streetwall.js, both tiers)
  for (const _ of buildStreetWall(world, track, layout)) yield TRACK_PHASES[6];
  // the skyline: the town on the horizon and the landmarks the straights point at (decor/skyline.js), in the scene itself, which the far culling leaves alone
  buildSkyline(scene, track);
  // the roadside's dressing reads what now stands (decor/roadside.js, "détaillés" only); its own batches are made by a second flush
  for (const _ of dressRoadside(world, track, layout)) yield TRACK_PHASES[6];
  for (const _ of flushInstanced(world)) yield TRACK_PHASES[6];
  // the ambient particles, where the decor now stands (ambient.js: GPU emitters, nothing headless)
  for (const _ of buildAmbient(world, track)) yield TRACK_PHASES[6];
  yield TRACK_PHASES[6];
  if (fold) for (const _ of foldStill(scene, world, fold !== 'merge')) yield TRACK_PHASES[7]; else STILL.length = 0;
  // the decor's pieces, for the far culling: the big stretched pieces one by one rather than the group that holds them all
  scene.userData.decor = world.children.flatMap(o => (o === decor ? o.children : [o]));
  yield TRACK_PHASES[7];
}

// ---------- Shared street furniture (stage 7) ----------
/**
 * The furniture every circuit gets, a generator yielding between its parts:
 * instanced lamps every 24 samples on alternate sides (the climate lights
 * their heads at night through G.lamps), the eight ad boards, the grandstand
 * at the line and four crowd zones (instanced spectators behind a merged
 * rail), then benches with a bin between the lamps and pigeon flocks on the
 * pavements, kept off the crowds, the boards and the crossings. Everything
 * repeated is an instanced batch (decor/street.js, crowd.js, flock.js),
 * flushed after the decor.
 */
function* furnish(scene, track, layout) {
  const N = G.N, samples = G.samples, hi = getPoly() === 'high';
  resetLife();
  // the samples taken: crowds, grandstand, boards, the crossing's street
  const busy = new Uint8Array(N), take = (from, to) => { for (let i = from; i < to; i++) busy[((i % N) + N) % N] = 1; };
  const zones = crowdZones(N);
  for (const [a, b] of zones) take(a - 4, b + 4);
  take(-36, 36);
  for (let i = 0; i < 8; i++) { const at = Math.floor(N * (0.07 + i * 0.118)); take(at - 4, at + 5); }
  for (const f of layout.features || []) if (f.t === 'crossing') { const at = Math.floor(f.f * N); take(at - 12, at + 13); }
  const side = (s, sg, d) => ({ x: s.x + s.sx * sg * (s.hw + d), z: s.z + s.sz * sg * (s.hw + d), y: s.y + sg * (s.hw + d) * (s.bank || 0) });
  for (let i = 0, k = 0; i < N; i += hi ? 24 : 36, k++) { const s = samples[i], sg = k % 2 ? 1 : -1, p = side(s, sg, 5.2); lampAt(scene, p.x, p.z, track.gravel ? 'plain' : 'paris', { world: true, y: p.y }); }
  for (let i = 0; i < 8; i++) adBoard(scene, Math.floor(N * (0.07 + i * 0.118)), i % 2 ? 1 : -1, ...ADS[i], getCustom().ads[i]);
  yield;
  G.crowd = [];
  grandstand(scene, 0, 1);
  crowdZone(scene, ...zones[0]);
  yield;
  for (const z of zones.slice(1)) { crowdZone(scene, ...z); yield; }
  // a bench and its bin between two lamps, facing the road; pigeons pecking further on
  for (let i = 12; i < N; i += hi ? 24 : 48) {
    if (busy[i]) continue;
    const s = samples[i], sg = (Math.floor(i / 24) % 2) ? -1 : 1, p = side(s, sg, 4.4), b = side(s, sg, 4.6);
    bench(scene, p.x, p.z, Math.atan2(-s.sx * sg, -s.sz * sg), { world: true, y: p.y });
    if (hi) litterBin(scene, b.x + s.tx * 1.8, b.z + s.tz * 1.8, { world: true, y: b.y });
  }
  for (let i = 75, k = 0; i < N; i += hi ? 150 : 225, k++) { if (busy[i]) continue; const s = samples[i], sg = k % 2 ? 1 : -1, p = side(s, sg, 3.6); flock(scene, p.x, p.z, { world: true, y: p.y, n: nOf(8), radius: 2.2 }); }
}

/** Every surface kind a build of `track` uses: the road's, the ground's, and its decor's once that is registered (decor/<id>.js SURFACES); the shared furniture and the features use none. */
export function surfacesOf(track) {
  return [...new Set([roadKindOf(track), track.gravel ? 'gravel' : 'grass', ...(DECOR_SURFACES[decorIdOf(track)] ?? [])])];
}

/** The road's surface kind: gravel for the park, cobbles for the butte, asphalt elsewhere. */
export const roadKindOf = track => (track.gravel ? 'gravel' : track.cobble ? 'cobble' : 'asphalt');
/** The road's surface texture (its colour map; surface(roadKindOf(track)) has the relief). */
export function roadTexOf(track) { return TEX[roadKindOf(track)]; }

/** The embankment: from the pavement's edge, at the road's height, down (or up) to the terrain EMBANK metres out, both sides laid as one ribbon kind (ribbonChunks). */
function embankment(ribbons, samples, color, stride = 1) {
  const N = samples.length, p = [], ix = [];
  for (const sg of [1, -1]) {
    const base = p.length / 3;
    for (let i = 0; i <= N; i += stride) { const s = samples[i % N]; const li = (s.hw + PAVEMENT) * sg, lo = (s.hw + PAVEMENT + EMBANK) * sg; const ox = s.x + s.sx * lo, oz = s.z + s.sz * lo; p.push(s.x + s.sx * li, roadY(s, li) + 0.35, s.z + s.sz * li, ox, terrainY(ox, oz), oz); }
    for (let i = 0; i < N / stride; i++) { const a = base + i * 2; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ color, roughness: 1, side: THREE.DoubleSide }), quads = N / stride;
  for (const side of [0, 1]) ribbons.lay('embankment', g, material, stride, { first: side * quads, quads });
}

/**
 * The ground plain, GROUND_SIZE metres square (4 km, past the sky dome): a grid whose heights follow the terrain within TERRAIN_REACH of the origin, flat beyond (and flat throughout on a flat circuit).
 * A generator that yields every few rows (the terrain's heights are the cost on a hilly circuit) and leaves the mesh in `out.mesh`.
 */
function* groundMesh(texture, normalMap, out) {
  // a flat circuit needs one quad; "détaillés" takes 31 m cells, "légers" 62 m, the terrain's blend being smooth over 220 m (DEC-050)
  const SIZE = GROUND_SIZE, CELLS = terrainFlat() ? 1 : getPoly() === 'high' ? GROUND_CELLS : GROUND_CELLS / 2, p = [], uv = [], ix = [];
  for (const _ of shapeGround(CELLS)) yield;
  for (let j = 0; j <= CELLS; j++) for (let i = 0; i <= CELLS; i++) {
    const x = -SIZE / 2 + i * SIZE / CELLS, z = -SIZE / 2 + j * SIZE / CELLS;
    p.push(x, terrainY(Math.min(x, SIZE / 2 - 0.01), Math.min(z, SIZE / 2 - 0.01)), z); uv.push(i / CELLS, j / CELLS);
  }
  for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) { const a = j * (CELLS + 1) + i; ix.push(a, a + CELLS + 1, a + 1, a + 1, a + CELLS + 1, a + CELLS + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals();
  const ground = new THREE.Mesh(g, disposable(new THREE.MeshStandardMaterial({ map: texture, normalMap, roughness: 1 }))); ground.receiveShadow = true;
  out.mesh = ground;
}

/**
 * Spread the themed decor, written for a scale-1 circuit, over a circuit
 * drawn at scale S. Big pieces -- palaces, buildings, lawns, the river, walls
 * -- stretch horizontally with the circuit, so they keep framing the road.
 * Small ones -- people, trees, lamps, cars, statues -- only move: they keep
 * their size, next to karts that kept theirs. Every piece is then set on the
 * ground where it stands (yAt): small ones at their own spot, big ones at
 * their centre.
 */
function* spreadDecor(decor, world, S) {
  decor.updateMatrixWorld(true);
  const size = new THREE.Vector3(), centre = new THREE.Vector3(), bb = new THREE.Box3();
  let n = 0;
  for (const child of [...decor.children]) {
    bb.setFromObject(child, true).getSize(size); bb.getCenter(centre);
    if (Math.max(size.x, size.z) < 14) { child.position.x *= S; child.position.z *= S; child.position.y += yAt(child.position.x, child.position.z); world.add(child); }
    else child.position.y += yAt(centre.x * S, centre.z * S);
    if (++n % SLICE_CHILDREN === 0) yield;
  }
  decor.scale.set(S, 1, S); world.add(decor);
}
