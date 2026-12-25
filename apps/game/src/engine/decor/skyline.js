// The skyline: a city on the horizon, for three hundred triangles (D14).
//
// Past the street walls the circuits ended on the fog: no town beyond the
// first row of houses, and the monuments (real meshes, swallowed by the fog)
// were a few pixels in one view of sixteen. The skyline is three rings of
// painted silhouettes standing round the loop -- the roofs near by, the city
// behind them, the hills on the horizon -- and a few landmark cards standing
// where the circuit's longest straights point. They are at real distances, so
// they slide against each other as the kart moves: parallax without a trick.
//
// One mesh, one draw, one texture per skyline style, kept for the session.
// The texture's channels are data, not a picture: red is the shade of the
// silhouette, green marks the windows that light up at night, alpha is the
// silhouette. The shader tints the shade, mixes it towards the fog's colour
// by a per-vertex haze (further is paler), and adds the windows by the
// night's strength; the weather writes those uniforms (climate.js
// hazeMaterial). The fog itself is off: the haze stands for it.
//
// The rings are blended, written without depth and ordered far to near in
// the index buffer, so the single draw composes them back to front over the
// sky; the depth test keeps them behind everything else.
//
// Headless nothing is drawn; the geometry is built all the same.

import * as THREE from '../three.js';

import { SKY_RADIUS, hazeMaterial } from '../climate.js';
import { canvasTexture } from '../primitives.js';
import { G, disposable, getPoly } from '../state.js';
import { atSea } from './context.js';

/** The texture: W x H pixels on « légers », twice that on « détaillés ». */
const W = 1024, H = 512;
/** The rows, in pixels on the « légers » texture: [top, height]; the landmarks' row is cut into CELLS cells. */
const ROW = Object.freeze({ near: [2, 92], city: [100, 92], far: [198, 60], marks: [264, 244] }), CELLS = 8;
/**
 * The rings, far to near: the atlas row, how far past the loop's reach the
 * ring stands, its height over the loop's lowest point, how many metres of
 * horizon one tile shows, its haze (the share of the fog's colour) and how
 * strongly its windows glow at night.
 */
export const RINGS = Object.freeze([
  Object.freeze({ row: 'far', out: 700, h: 150, tile: 2600, haze: 0.8, glow: 0 }),
  Object.freeze({ row: 'city', out: 430, h: 92, tile: 1150, haze: 0.58, glow: 0.7 }),
  Object.freeze({ row: 'near', out: 170, h: 36, tile: 420, haze: 0.34, glow: 1 }),
]);
const SEGMENTS = 48;

/** The landmarks: their cell in the atlas, and their size in metres (width x height) as a card on the city ring. */
export const LANDMARKS = Object.freeze({
  eiffel: { cell: 0, w: 105, h: 200 }, dome: { cell: 1, w: 120, h: 110 }, arc: { cell: 2, w: 95, h: 80 }, towers: { cell: 3, w: 100, h: 115 },
  sacrecoeur: { cell: 4, w: 150, h: 150 }, bonnemere: { cell: 5, w: 190, h: 175 }, chateau: { cell: 6, w: 300, h: 70 }, windmill: { cell: 7, w: 60, h: 70 },
});

/** The skyline styles: what each ring shows, the silhouettes' tint, and the landmarks the circuit's straights point at, longest first. */
export const SKYLINES = Object.freeze({
  paris: Object.freeze({ near: 'roofs', city: 'city', far: 'hills', tint: 0x55607a }),
  park: Object.freeze({ near: 'trees', city: 'forest', far: 'hills', tint: 0x4a6350 }),
  coast: Object.freeze({ near: 'roofs', city: 'slopes', far: 'hills', tint: 0x5b6680 }),
});

// ---------- Drawing ----------
const lcg = seed => { let s = seed >>> 0 || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
/** A fill of shade `v` (0..1, the red channel), with no window. */
const shade = v => 'rgb(' + Math.round(v * 255) + ',0,0)';
/** A window: the body's shade, and the green mark that lights at night. */
const windowFill = v => 'rgb(' + Math.round(v * 255) + ',255,0)';

/** A tileable line of hills: the ground line between x = 0 and w is a sum of whole-period sines. */
function hills(c, y0, w, h, rnd, v, rough) {
  const terms = Array.from({ length: rough }, (_, i) => [i + 1, rnd() * 7, (0.5 + rnd() * 0.5) / (i + 1)]), total = terms.reduce((a, t) => a + t[2], 0);
  c.fillStyle = shade(v); c.beginPath(); c.moveTo(0, y0 + h);
  for (let x = 0; x <= w; x += 2) { let s = 0; for (const [k, p, a] of terms) s += a * Math.sin(k * 2 * Math.PI * x / w + p); c.lineTo(x, y0 + h - h * (0.38 + 0.3 * s / total)); }
  c.lineTo(w, y0 + h); c.fill();
}
/** A row of buildings from x = 0 to w (the last meets the first): boxes of `lo`..`hi` px, chimneys or spires, windows. */
function blocks(c, y0, w, h, rnd, v, { lo, hi, minW, maxW, spires, lit }) {
  c.fillStyle = shade(v * 0.9); c.fillRect(0, y0 + h - lo * 0.6, w, lo * 0.6);   // a base, so no gap ever shows the sky between two blocks
  for (let x = 0; x < w;) {
    const bw = Math.min(w - x, minW + rnd() * (maxW - minW)), bh = lo + rnd() * (hi - lo), top = y0 + h - bh, sv = v * (0.82 + rnd() * 0.3);
    c.fillStyle = shade(sv); c.fillRect(x, top, bw + 1, bh);
    const kind = rnd();
    if (kind < 0.3) { c.beginPath(); c.moveTo(x, top); c.lineTo(x + bw / 2, top - bw * 0.22); c.lineTo(x + bw, top); c.fill(); }                      // a pitched roof
    else if (kind < 0.55) { c.fillRect(x + bw * 0.1, top - 3, bw * 0.8, 3); for (let k = 0; k < 2; k++) c.fillRect(x + bw * (0.2 + rnd() * 0.6), top - 8, 3, 8); }   // a mansard and chimneys
    else if (kind < 0.55 + spires) { c.beginPath(); c.moveTo(x + bw * 0.4, top); c.lineTo(x + bw * 0.5, top - bh * 0.7); c.lineTo(x + bw * 0.6, top); c.fill(); }   // a steeple
    else if (kind < 0.62 + spires) { c.beginPath(); c.arc(x + bw / 2, top, Math.min(bw * 0.3, bh * 0.4), Math.PI, 0); c.fill(); }                    // a dome
    // windows: a grid of marks, each lit for some
    c.fillStyle = windowFill(sv);
    for (let wy = top + 5; wy < y0 + h - 5; wy += 7) for (let wx = x + 3; wx < x + bw - 3; wx += 6) if (rnd() < lit) c.fillRect(wx, wy, 2, 3);
    x += bw;
  }
}
/** A tileable line of tree crowns. */
function crowns(c, y0, w, h, rnd, v, r0, r1) {
  c.fillStyle = shade(v * 0.9); c.fillRect(0, y0 + h * 0.6, w, h * 0.4);
  for (let x = 0; x < w;) { const r = r0 + rnd() * (r1 - r0); c.fillStyle = shade(v * (0.8 + rnd() * 0.35)); for (const dx of [0, w, -w]) { c.beginPath(); c.arc(x + dx, y0 + h - h * (0.25 + rnd() * 0.3), r, 0, 7); c.fill(); } x += r * (0.7 + rnd() * 0.5); }
}

/** The landmarks' silhouettes, each in a cell cw x ch px with its foot on the cell's bottom. */
const MARKS = {
  eiffel(c, x, y, cw, ch) {
    const m = x + cw / 2, b = y + ch;
    c.beginPath(); c.moveTo(m - cw * 0.42, b); c.quadraticCurveTo(m - cw * 0.1, b - ch * 0.45, m - cw * 0.035, y + 4); c.lineTo(m + cw * 0.035, y + 4); c.quadraticCurveTo(m + cw * 0.1, b - ch * 0.45, m + cw * 0.42, b);
    c.lineTo(m + cw * 0.24, b); c.quadraticCurveTo(m, b - ch * 0.3, m - cw * 0.24, b); c.fill();
    c.fillRect(m - cw * 0.3, b - ch * 0.3, cw * 0.6, ch * 0.03); c.fillRect(m - cw * 0.16, b - ch * 0.56, cw * 0.32, ch * 0.025); c.fillRect(m - 1.5, y, 3, 8);
  },
  dome(c, x, y, cw, ch) {
    const m = x + cw / 2, b = y + ch;
    c.fillRect(x + cw * 0.05, b - ch * 0.3, cw * 0.9, ch * 0.3); c.fillRect(m - cw * 0.22, b - ch * 0.55, cw * 0.44, ch * 0.3);
    c.beginPath(); c.ellipse(m, b - ch * 0.55, cw * 0.2, ch * 0.3, 0, Math.PI, 0); c.fill(); c.fillRect(m - 2, y + 2, 4, ch * 0.2);
  },
  arc(c, x, y, cw, ch) {
    const b = y + ch; c.fillRect(x + cw * 0.08, y + ch * 0.1, cw * 0.84, ch * 0.9);
    c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.moveTo(x + cw * 0.34, b); c.lineTo(x + cw * 0.34, b - ch * 0.4); c.arc(x + cw / 2, b - ch * 0.4, cw * 0.16, Math.PI, 0); c.lineTo(x + cw * 0.66, b); c.fill(); c.globalCompositeOperation = 'source-over';
  },
  towers(c, x, y, cw, ch) {
    const b = y + ch; c.fillRect(x + cw * 0.1, b - ch * 0.55, cw * 0.8, ch * 0.55);
    for (const tx of [0.14, 0.6]) c.fillRect(x + cw * tx, y + ch * 0.08, cw * 0.26, ch * 0.92);
    c.beginPath(); c.moveTo(x + cw * 0.86, b - ch * 0.55); c.lineTo(x + cw * 0.9, y); c.lineTo(x + cw * 0.94, b - ch * 0.55); c.fill();
  },
  sacrecoeur(c, x, y, cw, ch) {
    const m = x + cw / 2, b = y + ch;
    c.beginPath(); c.moveTo(x, b); c.quadraticCurveTo(m, b - ch * 0.5, x + cw, b); c.fill();   // the butte
    c.fillRect(m - cw * 0.26, b - ch * 0.48, cw * 0.52, ch * 0.3);
    for (const [dx, r, up] of [[0, 0.11, 0.62], [-0.19, 0.06, 0.5], [0.19, 0.06, 0.5]]) { c.fillRect(m + cw * (dx - r), b - ch * up, cw * 2 * r, ch * 0.2); c.beginPath(); c.ellipse(m + cw * dx, b - ch * up, cw * r, ch * (r * 2.2), 0, Math.PI, 0); c.fill(); c.fillRect(m + cw * dx - 1, b - ch * (up + r * 2.2) - 5, 2, 6); }
    c.fillRect(m + cw * 0.3, b - ch * 0.62, cw * 0.06, ch * 0.4);   // the campanile
  },
  bonnemere(c, x, y, cw, ch) {
    const m = x + cw * 0.55, b = y + ch;
    c.beginPath(); c.moveTo(x, b); c.bezierCurveTo(x + cw * 0.3, b - ch * 0.7, x + cw * 0.75, b - ch * 0.7, x + cw, b); c.fill();   // the hill
    c.fillRect(m - cw * 0.12, b - ch * 0.66, cw * 0.2, ch * 0.2); c.fillRect(m + cw * 0.02, b - ch * 0.88, cw * 0.07, ch * 0.4);
    c.beginPath(); c.arc(m - cw * 0.04, b - ch * 0.66, cw * 0.05, Math.PI, 0); c.fill();
    c.fillRect(m + cw * 0.045, y, cw * 0.02, ch * 0.14); c.beginPath(); c.arc(m + cw * 0.055, y + 3, 3, 0, 7); c.fill();   // the statue
  },
  chateau(c, x, y, cw, ch) {
    const b = y + ch; c.fillRect(x + 2, b - ch * 0.36, cw - 4, ch * 0.36); c.fillRect(x + cw * 0.3, b - ch * 0.5, cw * 0.4, ch * 0.5);
    c.beginPath(); c.moveTo(x + 2, b - ch * 0.36); c.lineTo(x + cw * 0.06, b - ch * 0.5); c.lineTo(x + cw * 0.94, b - ch * 0.5); c.lineTo(x + cw - 2, b - ch * 0.36); c.fill();
    c.beginPath(); c.moveTo(x + cw * 0.3, b - ch * 0.5); c.lineTo(x + cw * 0.34, b - ch * 0.66); c.lineTo(x + cw * 0.66, b - ch * 0.66); c.lineTo(x + cw * 0.7, b - ch * 0.5); c.fill();
    for (let k = 0; k < 9; k++) c.fillRect(x + cw * (0.08 + k * 0.105), b - ch * 0.6, 2, ch * 0.12);   // chimneys
  },
  windmill(c, x, y, cw, ch) {
    const m = x + cw / 2, b = y + ch; c.beginPath(); c.moveTo(m - cw * 0.2, b); c.lineTo(m - cw * 0.13, b - ch * 0.6); c.lineTo(m + cw * 0.13, b - ch * 0.6); c.lineTo(m + cw * 0.2, b); c.fill();
    c.beginPath(); c.moveTo(m - cw * 0.16, b - ch * 0.6); c.lineTo(m, b - ch * 0.78); c.lineTo(m + cw * 0.16, b - ch * 0.6); c.fill();
    c.save(); c.translate(m, b - ch * 0.62); c.rotate(0.5); for (let k = 0; k < 4; k++) { c.rotate(Math.PI / 2); c.fillRect(-2, 0, 4, ch * 0.36); c.fillRect(-2, ch * 0.1, 9, ch * 0.26); } c.restore();
  },
};

/** Where landmark `name` is drawn in the texture, in pixels of the W x H layout: { x, y, w, h }, its foot on its row's bottom. */
export function markRect(name) {
  const m = LANDMARKS[name], [my, mh] = ROW.marks, cw = W / CELLS, ar = m.w / m.h, w = Math.min(cw - 8, (mh - 6) * ar), h = w / ar;
  return { x: m.cell * cw + (cw - w) / 2, y: my + mh - h, w, h };
}

/** Draw a skyline style's whole texture on a context of W x H units. */
function drawSkyline(c, styleId) {
  const st = SKYLINES[styleId], rnd = lcg(Object.keys(SKYLINES).indexOf(styleId) * 104729 + 3);
  c.clearRect(0, 0, W, H);
  const [fy, fh] = ROW.far; hills(c, fy, W, fh, rnd, 0.92, 5);
  const [cy, ch] = ROW.city;
  if (st.city === 'city') { hills(c, cy, W, ch * 0.9, rnd, 0.9, 3); blocks(c, cy, W, ch, rnd, 0.8, { lo: 26, hi: 62, minW: 14, maxW: 46, spires: 0.08, lit: 0.22 }); }
  else if (st.city === 'slopes') { hills(c, cy, W, ch, rnd, 0.86, 6); blocks(c, cy, W, ch, rnd, 0.76, { lo: 12, hi: 34, minW: 10, maxW: 26, spires: 0.03, lit: 0.2 }); }
  else { hills(c, cy, W, ch, rnd, 0.9, 4); crowns(c, cy, W, ch * 0.9, rnd, 0.78, 9, 20); }
  const [ny, nh] = ROW.near;
  if (st.near === 'trees') crowns(c, ny, W, nh, rnd, 0.7, 14, 30);
  else blocks(c, ny, W, nh, rnd, 0.66, { lo: 34, hi: 74, minW: 30, maxW: 70, spires: 0.02, lit: 0.3 });
  c.fillStyle = shade(0.74);
  for (const name of Object.keys(LANDMARKS)) { const r = markRect(name); MARKS[name](c, r.x, r.y, r.w, r.h); }
}

const cache = new Map();
/** A skyline style's texture at this detail level, kept for the session. Headless: an empty texture. */
function skylineTexture(styleId) {
  const s = getPoly() === 'high' ? 2 : 1, key = styleId + '@' + s;
  let t = cache.get(key);
  if (!t) { t = canvasTexture(W * s, H * s, c => { c.setTransform(s, 0, 0, s, 0, 0); drawSkyline(c, styleId); }); t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; cache.set(key, t); }
  return t;
}

const materials = new Map();
/** A skyline style's material (kept for the session with its texture); its uHaze, uLight and uNight are the weather's. */
export function skylineMaterial(styleId) {
  const map = skylineTexture(styleId);
  let m = materials.get(styleId);
  if (!m || m.uniforms.uMap.value !== map) {
    m = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uTint: { value: new THREE.Color(SKYLINES[styleId].tint) }, uHaze: { value: new THREE.Color(0xffffff) }, uLight: { value: 1 }, uNight: { value: 0 } },
      vertexShader: 'attribute vec3 aHaze; varying vec2 vUv; varying vec3 vHaze; void main() { vUv = uv; vHaze = aHaze; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D uMap; uniform vec3 uTint, uHaze; uniform float uLight, uNight; varying vec2 vUv; varying vec3 vHaze;\n'
        + 'void main() { vec4 t = texture2D(uMap, vUv); vec3 col = mix(uTint * t.r * uLight, uHaze, vHaze.x);\n'
        + '  col += vec3(1.0, 0.8, 0.5) * (t.g * uNight * vHaze.y); gl_FragColor = vec4(col, t.a * vHaze.z); }',
      transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
    });
    m.name = 'skyline:' + styleId; materials.set(styleId, m);
  }
  return m;
}

/**
 * The circuit's straights, longest first: `[{ i, len, x, z, dx, dz }]`, the
 * sample at a straight's end, its length in metres and its direction. A
 * straight is a run of samples whose heading stays within 4 degrees.
 */
export function straights(min = 150) {
  const S = G.samples, N = G.N, out = [];
  let a = 0;
  while (a < N) {
    const s0 = S[a]; let b = a + 1;
    while (b < N && S[b].tx * s0.tx + S[b].tz * s0.tz > 0.9976) b++;
    const e = S[b - 1], len = Math.hypot(e.x - s0.x, e.z - s0.z);
    if (len >= min) out.push({ i: b - 1, len, x: e.x, z: e.z, dx: s0.tx, dz: s0.tz });
    a = b;
  }
  return out.sort((p, q) => q.len - p.len);
}

/**
 * Build circuit `track`'s skyline into `scene` (not into the decor's world:
 * the far culling must leave it alone). Nothing on a circuit without
 * `skyline` data. Returns the mesh, or null.
 */
export function buildSkyline(scene, track) {
  const cfg = track.skyline, st = cfg && SKYLINES[cfg.style];
  if (!st || !G.N) return null;
  const S = G.samples, N = G.N;
  let cx = 0, cz = 0; for (const s of S) { cx += s.x; cz += s.z; } cx /= N; cz /= N;
  let reach = 0, low = Infinity; for (const s of S) { reach = Math.max(reach, Math.hypot(s.x - cx, s.z - cz)); low = Math.min(low, s.y || 0); }
  const limit = SKY_RADIUS - 60 - Math.hypot(cx, cz);   // inside the sky dome
  const pos = [], uv = [], haze = [], idx = [];
  const rowV = name => { const [top, h] = ROW[name]; return [1 - (top + h) / H, 1 - top / H]; };
  const radii = [];
  for (const ring of RINGS) {
    // drawn in together where the sky dome is near (a loop off the origin), so the rings keep their order and their spacing's shape
    const r = reach + ring.out * Math.min(1, (limit - reach) / RINGS[0].out), [v0, v1] = rowV(ring.row);
    radii.push(r);
    const repeats = Math.max(1, Math.round(2 * Math.PI * r / ring.tile)), o = pos.length / 3;
    for (let j = 0; j <= SEGMENTS; j++) {
      const a = j / SEGMENTS * 2 * Math.PI, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      // over the sea the two nearer rings would be roofs standing in the water: they fade out there, the horizon stays
      const alpha = ring.row !== 'far' && atSea(cx + Math.cos(a) * (reach + 40), cz + Math.sin(a) * (reach + 40), 60) ? 0 : 1;
      for (const [y, v] of [[low - 30, v0], [low + ring.h, v1]]) { pos.push(x, y, z); uv.push(j / SEGMENTS * repeats, v); haze.push(ring.haze, ring.glow, alpha); }
    }
    for (let j = 0; j < SEGMENTS; j++) { const p = o + j * 2; idx.push(p, p + 1, p + 3, p, p + 3, p + 2); }
  }
  // the landmarks, where the longest straights point: a card just inside the city ring, across the straight's axis
  const marks = [], lines = straights(), rCity = radii[1] - 25;
  for (const [k, name] of (cfg.marks || []).entries()) {
    const L = LANDMARKS[name], line = lines[k]; if (!L || !line) break;
    // where the straight's ray leaves the city ring: |P + t D - C| = rCity
    const px = line.x - cx, pz = line.z - cz, bq = px * line.dx + pz * line.dz, cq = px * px + pz * pz - rCity * rCity, t = -bq + Math.sqrt(Math.max(0, bq * bq - cq));
    const x = line.x + line.dx * t, z = line.z + line.dz * t;
    if (atSea(x, z, 0)) continue;
    const ax = -line.dz, az = line.dx, o = pos.length / 3, r = markRect(name), u0 = r.x / W, u1 = (r.x + r.w) / W, vb = 1 - (r.y + r.h) / H, vt = 1 - r.y / H;
    for (const [sx, y, u, v] of [[-1, 0, u0, vb], [1, 0, u1, vb], [1, L.h, u1, vt], [-1, L.h, u0, vt]]) { pos.push(x + ax * sx * L.w / 2, low - 4 + y, z + az * sx * L.w / 2); uv.push(u, v); haze.push(0.5, 0.4, 1); }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    marks.push({ name, x, z, straight: line.len });
  }
  // the landmark cards stand between the city ring and the near one: reorder so the near ring's triangles come last
  const nearCount = SEGMENTS * 6, markCount = marks.length * 6, total = idx.length;
  const ordered = idx.slice(0, total - markCount - nearCount).concat(idx.slice(total - markCount), idx.slice(total - markCount - nearCount, total - markCount));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aHaze', new THREE.Float32BufferAttribute(haze, 3));
  g.setIndex(ordered);
  const mesh = new THREE.Mesh(disposable(g), hazeMaterial(skylineMaterial(cfg.style)));
  mesh.name = 'skyline'; mesh.frustumCulled = false; mesh.renderOrder = -20; mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.userData.marks = marks; mesh.userData.radii = radii;
  scene.add(mesh);
  return mesh;
}
