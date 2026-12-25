// Stateless GPU particles (three r128).
//
// vfx.js keeps the gameplay bursts: pooled instances whose matrices the CPU
// writes every frame. This module is the second family, for everything that
// only ever needs a clock: ambient life (confetti, leaves, fountains, birds,
// mist, flashes), weather (rain, dust) and the finish line's celebration.
//
// An emitter is one draw call: an InstancedBufferGeometry of one quad whose
// per-instance attributes (origin, velocity, seeds, size/life/sprite/aspect,
// colour) are written ONCE, when it is built. Every position, rotation, fade
// and sprite frame is then computed in the vertex shader from a single shared
// `uTime` uniform: nothing is uploaded and no JavaScript runs per particle or
// per emitter in a frame. updateParticles(time) sets that one uniform.
//
// Four motion recipes, picked per kind by a shader define:
//
// - ballistic: origin + v * age + gravity, optional drag, sway and wind,
//   looping on `fract` with a fade at both ends of a life (confetti, leaves,
//   petals, fountains, sea spray in bursts, steam, mist); as a ONE_SHOT it
//   plays a few cycles from a `uStart` time instead (confetti cannons,
//   fireworks), so a celebration is triggered by writing one uniform;
// - wrap: a cloud that follows the camera: positions drift with the wind and
//   are wrapped with `mod` into a box around the built-in cameraPosition
//   (rain, dust, flying papers, fireflies), fading at the box's edges;
// - orbit: birds wheeling on seeded ellipses, flapping between two frames;
// - flash: fixed points gated on for a few hundredths of a period.
//
// Quads face the camera (built in view space), or are stretched along their
// velocity (rain, dust). The sprites come from one procedural 512 px atlas
// (4 x 4 cells) shared by every emitter and kept for the session. Blending
// is premultiplied: alpha-blended and additive kinds share one blend state
// (an additive sprite writes alpha 0). Fog comes from three's own chunks and
// uniforms, so particles sink into the scene's fog like everything else.
// depthWrite is off and nothing is sorted: the alpha kinds are thin enough
// for their order not to show.
//
// Headless (the game server, DEC-014: no DOM, no WebGL) nothing here builds:
// createEmitter returns null unless a test switches the module on with
// setParticlesHeadless(false). Simulation code never reads this module.
import * as THREE from './three.js';

import { canvasTexture } from './primitives.js';

let headless = typeof document === 'undefined';
/** Force the browser path on (false) or off (true): tests build emitters in node. */
export function setParticlesHeadless(on) { headless = !!on; }
/** Whether emitters are built here: in a browser, or in a test that asked. */
export const particlesLive = () => !headless;

/** The one clock every emitter reads (seconds). The same uniform object is shared by every material. */
const TIME = { value: 0 };
/** Set the particles' clock: the only per-frame work the whole family needs. */
export function updateParticles(time) { TIME.value = time; }
/** The particles' clock now. */
export const particleTime = () => TIME.value;

// ---------- The atlas ----------
/** Sprites per side of the atlas, and its size in pixels. */
export const ATLAS_GRID = 4, ATLAS_SIZE = 512;
/** The atlas cells, row by row from the top left. */
export const SPRITES = Object.freeze({ soft: 0, confetti: 1, streak: 2, leaf: 3, paper: 4, petal: 5, droplet: 6, puff: 7, birdUp: 8, birdDown: 9, star: 10, leafLobed: 11, ring: 12, dot: 13, spark: 14, puff2: 15 });

/** Draw the sixteen sprites, white on transparent, each inside the middle of its cell so mip levels do not bleed. */
function drawAtlas(c, size) {
  const n = ATLAS_GRID, cell = size / n;
  c.clearRect(0, 0, size, size);
  const at = (i, fn) => { c.save(); c.translate((i % n) * cell + cell / 2, Math.floor(i / n) * cell + cell / 2); c.scale(cell / 128, cell / 128); fn(); c.restore(); };
  const radial = (r, stops) => { const g = c.createRadialGradient(0, 0, 0, 0, 0, r); for (const [o, a] of stops) g.addColorStop(o, 'rgba(255,255,255,' + a + ')'); return g; };
  const W = 'rgba(255,255,255,';
  at(SPRITES.soft, () => { c.fillStyle = radial(50, [[0, 1], [0.3, 0.6], [0.65, 0.16], [1, 0]]); c.fillRect(-52, -52, 104, 104); });
  at(SPRITES.confetti, () => { const g = c.createLinearGradient(-40, -26, 40, 26); g.addColorStop(0, W + '1)'); g.addColorStop(0.5, 'rgba(225,225,225,1)'); g.addColorStop(1, W + '1)'); c.fillStyle = g; c.fillRect(-42, -42, 84, 84); });
  at(SPRITES.streak, () => { c.scale(0.2, 1); c.fillStyle = radial(50, [[0, 1], [0.35, 0.75], [0.7, 0.25], [1, 0]]); c.fillRect(-50, -50, 100, 100); });   // a soft line: a round gradient squeezed thin
  at(SPRITES.leaf, () => {
    c.fillStyle = W + '1)'; c.beginPath(); c.moveTo(0, -46); c.bezierCurveTo(34, -24, 30, 24, 0, 44); c.bezierCurveTo(-30, 24, -34, -24, 0, -46); c.fill();
    c.strokeStyle = 'rgba(170,170,170,1)'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, -40); c.lineTo(0, 46); for (const y of [-18, 0, 18]) { c.moveTo(0, y); c.lineTo(16, y - 10); c.moveTo(0, y); c.lineTo(-16, y - 10); } c.stroke();
  });
  at(SPRITES.paper, () => { c.fillStyle = W + '1)'; c.fillRect(-32, -44, 64, 88); c.fillStyle = 'rgba(150,150,160,1)'; for (let y = -34; y <= 30; y += 9) c.fillRect(-24, y, y > 24 ? 26 : 48, 3); });
  at(SPRITES.petal, () => { const g = c.createLinearGradient(0, -40, 0, 40); g.addColorStop(0, W + '1)'); g.addColorStop(1, 'rgba(215,215,215,1)'); c.fillStyle = g; c.beginPath(); c.moveTo(0, 42); c.bezierCurveTo(-40, 6, -26, -42, 0, -30); c.bezierCurveTo(26, -42, 40, 6, 0, 42); c.fill(); });
  at(SPRITES.droplet, () => { c.fillStyle = radial(44, [[0, 1], [0.45, 0.85], [0.8, 0.25], [1, 0]]); c.beginPath(); c.moveTo(0, -48); c.bezierCurveTo(26, -8, 34, 12, 0, 46); c.bezierCurveTo(-34, 12, -26, -8, 0, -48); c.fill(); });
  const puff = (i, blobs) => at(i, () => { for (const [x, y, r] of blobs) { c.save(); c.translate(x, y); c.fillStyle = radial(r, [[0, 0.55], [0.55, 0.3], [1, 0]]); c.fillRect(-r, -r, r * 2, r * 2); c.restore(); } });
  puff(SPRITES.puff, [[0, 4, 34], [-18, -6, 26], [17, -10, 28], [4, -20, 24], [-8, 16, 24], [14, 14, 22]]);
  puff(SPRITES.puff2, [[0, 0, 32], [-20, 8, 24], [20, 6, 26], [-6, -18, 26], [10, -16, 22], [0, 18, 24]]);
  const bird = (i, tip) => at(i, () => {
    c.fillStyle = W + '1)'; c.beginPath();
    c.moveTo(0, 8); c.quadraticCurveTo(-18, tip * 0.25 - 4, -48, tip); c.quadraticCurveTo(-22, tip * 0.2 + 10, -5, 15); c.lineTo(0, 22); c.lineTo(5, 15);
    c.quadraticCurveTo(22, tip * 0.2 + 10, 48, tip); c.quadraticCurveTo(18, tip * 0.25 - 4, 0, 8); c.fill();
    c.beginPath(); c.ellipse(0, 12, 6, 11, 0, 0, Math.PI * 2); c.fill();
  });
  bird(SPRITES.birdUp, -30); bird(SPRITES.birdDown, 30);
  at(SPRITES.star, () => {
    c.fillStyle = radial(50, [[0, 1], [0.12, 0.8], [0.4, 0.14], [1, 0]]); c.fillRect(-50, -50, 100, 100);
    c.fillStyle = W + '0.95)'; for (let k = 0; k < 2; k++) { c.rotate(Math.PI / 2 * k); c.beginPath(); c.moveTo(0, -50); c.quadraticCurveTo(3, -3, 50, 0); c.quadraticCurveTo(3, 3, 0, 50); c.quadraticCurveTo(-3, 3, -50, 0); c.quadraticCurveTo(-3, -3, 0, -50); c.fill(); }
  });
  at(SPRITES.leafLobed, () => {
    c.fillStyle = W + '1)'; c.beginPath(); const lobes = 5;
    for (let k = 0; k <= lobes * 2; k++) { const a = -Math.PI / 2 + (k / (lobes * 2) - 0.5) * Math.PI * 1.7, r = k % 2 ? 22 : 44; if (k === 0) c.moveTo(Math.cos(a) * r, Math.sin(a) * r + 6); else c.lineTo(Math.cos(a) * r, Math.sin(a) * r + 6); }
    c.lineTo(3, 40); c.lineTo(3, 48); c.lineTo(-3, 48); c.lineTo(-3, 40); c.closePath(); c.fill();
    c.strokeStyle = 'rgba(170,170,170,1)'; c.lineWidth = 2.5; c.beginPath(); for (const a of [-2.4, -1.57, -0.74]) { c.moveTo(0, 30); c.lineTo(Math.cos(a) * 34, 6 + Math.sin(a) * 34); } c.stroke();
  });
  at(SPRITES.ring, () => { c.strokeStyle = W + '0.9)'; c.lineWidth = 7; c.beginPath(); c.ellipse(0, 0, 40, 40, 0, 0, Math.PI * 2); c.stroke(); });
  at(SPRITES.dot, () => { c.fillStyle = radial(44, [[0, 1], [0.8, 1], [1, 0]]); c.fillRect(-46, -46, 92, 92); });
  at(SPRITES.spark, () => { c.fillStyle = radial(48, [[0, 1], [0.2, 0.9], [0.5, 0.25], [1, 0]]); c.fillRect(-50, -50, 100, 100); });
}

let ATLAS = null;
/** The shared sprite atlas, drawn on first use and kept for the session (an empty texture headless). */
export function particleAtlas() {
  if (ATLAS) return ATLAS;
  ATLAS = canvasTexture(ATLAS_SIZE, ATLAS_SIZE, drawAtlas);
  ATLAS.name = 'particles:atlas'; ATLAS.premultiplyAlpha = true;
  ATLAS.minFilter = THREE.LinearMipmapLinearFilter; ATLAS.magFilter = THREE.LinearFilter; ATLAS.anisotropy = 1;
  return ATLAS;
}
/** Free the atlas: call it with the renderer (a page being torn down, a lost context). The next emitter draws it anew. */
export function disposeParticleAtlas() { if (ATLAS) { ATLAS.dispose(); ATLAS = null; } }

// ---------- The shaders ----------
const VERTEX = /* glsl */`
uniform float uTime, uStart, uCycles, uGravity, uDrag, uSpin, uTumble, uDuty, uBlink, uFlap, uOpacity, uMaxScreen, uGrid;
uniform vec2 uSway, uGrow, uFadeT, uFar, uNear;
uniform vec3 uWind, uBox, uBoxOffset, uJitter, uTint;
attribute vec3 aOrigin, aVel, aColor;
attribute vec4 aSeed, aParams;
varying vec2 vUv;
varying vec4 vColor;
#include <fog_pars_vertex>
void main() {
  float life = aParams.y, t = 0.0, age = uTime, alive = 1.0, size = aParams.x;
  vec3 p = aOrigin, vel = aVel + uWind;
#if defined(MODE_BALLISTIC)
  #ifdef ONE_SHOT
    float cyc = (uTime - uStart) / life - aSeed.x;
    float n = floor(cyc);
    alive = step(0.0, cyc) * step(n, uCycles - 0.5);
    float jh = n * 7.31 + aSeed.w * 31.7;
    p += (fract(sin(vec3(jh, jh + 1.7, jh + 4.1)) * 43758.5453) - 0.5) * uJitter;
  #else
    float cyc = aSeed.x + uTime / life;
  #endif
  t = fract(cyc) / uDuty;
  alive *= step(t, 1.0);
  t = min(t, 1.0);
  age = t * life * uDuty;
  float ad = uDrag > 0.0 ? (1.0 - exp(-uDrag * age)) / uDrag : age;
  p += aVel * ad + uWind * age;
  p.y -= 0.5 * uGravity * age * age;
  vel = aVel * (uDrag > 0.0 ? exp(-uDrag * age) : 1.0) + uWind;
  vel.y -= uGravity * age;
  alive *= smoothstep(0.0, max(uFadeT.x, 0.0001), t) * (1.0 - smoothstep(min(uFadeT.y, 0.9999), 1.0, t));
  size *= mix(uGrow.x, uGrow.y, t);
#elif defined(MODE_WRAP)
  vec3 c = cameraPosition + uBoxOffset, hb = uBox * 0.5;
  p = mod(p + vel * uTime - c + hb, uBox) - hb;
  vec3 e = abs(p) / hb;
  alive *= (1.0 - smoothstep(0.7, 1.0, max(e.x, e.z))) * (1.0 - smoothstep(0.8, 1.0, e.y));
  p += c;
#elif defined(MODE_ORBIT)
  float a = aSeed.x * 6.2832 + uTime * life;
  float rr = 1.0 + 0.18 * sin(a * 2.7 + aSeed.y * 6.2832);
  p += vec3(cos(a) * aVel.x * rr, sin(a * 1.9 + aSeed.y * 6.2832) * aVel.y, sin(a) * aVel.z * rr);
#elif defined(MODE_FLASH)
  float g = fract(aSeed.x + uTime * life);
  float f = smoothstep(0.0, 0.006, g) * (1.0 - smoothstep(0.02, 0.07, g));
  alive *= f;
  size *= 0.55 + 0.45 * f;
#endif
#if defined(MODE_BALLISTIC) || defined(MODE_WRAP)
  p += vec3(sin(age * uSway.y + aSeed.y * 6.2832), 0.35 * sin(age * uSway.y * 1.31 + aSeed.w * 6.2832), cos(age * uSway.y * 0.83 + aSeed.z * 6.2832)) * uSway.x;
#endif
  if (uBlink > 0.0) alive *= pow(0.5 + 0.5 * sin(uTime * uBlink * (0.6 + aSeed.w) + aSeed.x * 6.2832), 3.0);

  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  float d = -mvPosition.z;
  alive *= (1.0 - smoothstep(uFar.x, uFar.y, d)) * smoothstep(uNear.x, uNear.y, d);
  size = min(size, uMaxScreen * 2.0 * max(d, 0.0) / projectionMatrix[1][1]);
  size *= step(0.004, alive);
  vec2 corner = position.xy;
#ifdef STRETCH
  vec3 axis = (modelViewMatrix * vec4(vel, 0.0)).xyz;
  axis = normalize(axis + vec3(0.0, 0.00001, 0.0));
  vec3 across = normalize(cross(axis, normalize(mvPosition.xyz)) + vec3(0.00001, 0.0, 0.0));
  mvPosition.xyz += across * corner.x * size + axis * corner.y * size * aParams.w;
#else
  corner.y *= aParams.w;
  if (uTumble > 0.0) corner.x *= cos(age * uTumble * (0.5 + aSeed.z) + aSeed.y * 6.2832);
  float ang = aSeed.w * 6.2832 * step(0.0001, abs(uSpin)) + age * uSpin * (aSeed.y * 2.0 - 1.0);
  float cs = cos(ang), sn = sin(ang);
  mvPosition.xy += vec2(corner.x * cs - corner.y * sn, corner.x * sn + corner.y * cs) * size;
#endif
  gl_Position = projectionMatrix * mvPosition;

  float cell = aParams.z;
  if (uFlap > 0.0) cell += step(0.5, fract(uTime * uFlap * (0.8 + 0.4 * aSeed.z) + aSeed.w));
  vec2 cr = vec2(mod(cell, uGrid), floor(cell / uGrid));
  vUv = vec2((cr.x + uv.x) / uGrid, 1.0 - (cr.y + 1.0 - uv.y) / uGrid);
  vColor = vec4(aColor * uTint, alive * uOpacity);
  #include <fog_vertex>
}`;

const FRAGMENT = /* glsl */`
uniform sampler2D uMap;
uniform float uAdditive;
varying vec2 vUv;
varying vec4 vColor;
#include <fog_pars_fragment>
void main() {
  vec4 tex = texture2D(uMap, vUv);
  vec4 c = vec4(vColor.rgb * tex.rgb, tex.a) * vColor.a;
  #ifdef USE_FOG
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    c.rgb = mix(c.rgb, fogColor * c.a * (1.0 - uAdditive), fogFactor);
  #endif
  c.a *= 1.0 - uAdditive;
  gl_FragColor = c;
}`;

/** The motion recipes (one shader define each). */
export const MODES = Object.freeze(['ballistic', 'wrap', 'orbit', 'flash']);

const v2 = a => new THREE.Vector2(a[0], a[1]), v3 = a => new THREE.Vector3(a[0], a[1], a[2]);
/** What a spec may set, with its default: the uniforms of one emitter. */
const DEFAULTS = Object.freeze({
  wind: [0, 0, 0], gravity: 0, drag: 0, sway: [0, 1], spin: 0, tumble: 0, grow: [1, 1], fade: [0.1, 0.85], far: [140, 200], near: [2.5, 7], duty: 1,
  box: [1, 1, 1], boxOffset: [0, 0, 0], blink: 0, flap: 0, opacity: 1, tint: [1, 1, 1], cycles: 1, jitter: [0, 0, 0], maxScreen: 0.05,   // a twentieth of the view's height at most, and faded out within 7 m: the playtest saw confetti, leaflets and leaves the size of a kart cross the camera
 
});

function materialOf(spec) {
  const o = { ...DEFAULTS, ...spec };
  const uniforms = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    uMap: { value: particleAtlas() }, uGrid: { value: ATLAS_GRID }, uAdditive: { value: o.blend === 'additive' ? 1 : 0 },
    uStart: { value: 0 }, uCycles: { value: o.cycles }, uGravity: { value: o.gravity }, uDrag: { value: o.drag }, uSpin: { value: o.spin }, uTumble: { value: o.tumble },
    uDuty: { value: o.duty }, uBlink: { value: o.blink }, uFlap: { value: o.flap }, uOpacity: { value: o.opacity }, uMaxScreen: { value: o.maxScreen },
    uSway: { value: v2(o.sway) }, uGrow: { value: v2(o.grow) }, uFadeT: { value: v2(o.fade) }, uFar: { value: v2(o.far) }, uNear: { value: v2(o.near) },
    uWind: { value: v3(o.wind) }, uBox: { value: v3(o.box) }, uBoxOffset: { value: v3(o.boxOffset) }, uJitter: { value: v3(o.jitter) }, uTint: { value: v3(o.tint) },
  };
  uniforms.uTime = TIME;   // by reference: one write a frame reaches every emitter
  const defines = { ['MODE_' + o.mode.toUpperCase()]: '' };
  if (o.stretch) defines.STRETCH = '';
  if (o.oneShot) defines.ONE_SHOT = '';
  const m = new THREE.ShaderMaterial({ uniforms, defines, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, depthTest: true, fog: true, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.NormalBlending, premultipliedAlpha: true });
  m.name = 'particles:' + (spec.kind || o.mode);
  return m;
}

/** A small seeded generator (mulberry32): the particles never draw from Math.random, whose sequence the decor's tests pin. */
export function particleRng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.range = (a, b) => a + next() * (b - a);
  next.pick = list => list[Math.floor(next() * list.length) % list.length];
  return next;
}

const COL = new THREE.Color();
/**
 * Build one emitter from a raw spec: one draw call, or null headless / when `count` is 0.
 *
 * `spec`: `mode` (MODES), `blend` ('alpha' | 'additive'), `count`, `stretch` (quads along their velocity), `oneShot`
 * (ballistic only: plays `cycles` lives from start()), the uniforms of DEFAULTS, and `fill(i, P)`, called once per
 * instance to write it: P.origin(x, y, z), P.vel(x, y, z), P.seed(a, b, c, d) (0..1 each; a is the phase),
 * P.params(size, life, sprite, aspect) and P.color(hex, scale). In orbit mode vel is the ellipse's (rx, bob, rz) and
 * life the angular speed (rad/s); in flash mode life is the rate (1/s). `bounds`: { x, y, z, r } to cull by, or
 * 'camera' for a cloud that follows the camera (never culled); by default the sphere round every instance's path.
 *
 * Returns a Mesh with dispose() (geometry and material; the atlas is shared), start(time) for one-shots, and
 * userData.particles = { kind, mode, count, blend }. Nothing in it changes after this call but uniforms.
 */
export function createEmitterRaw(spec) {
  const count = Math.floor(spec.count || 0);
  if (headless || count <= 0) return null;
  const o = { ...DEFAULTS, ...spec };
  const origin = new Float32Array(count * 3), vel = new Float32Array(count * 3), color = new Float32Array(count * 3), seed = new Float32Array(count * 4), params = new Float32Array(count * 4);
  let i = 0;
  const P = {
    origin(x, y, z) { origin[i * 3] = x; origin[i * 3 + 1] = y; origin[i * 3 + 2] = z; },
    vel(x, y, z) { vel[i * 3] = x; vel[i * 3 + 1] = y; vel[i * 3 + 2] = z; },
    seed(a, b, c, d) { seed[i * 4] = a; seed[i * 4 + 1] = b; seed[i * 4 + 2] = c; seed[i * 4 + 3] = d; },
    params(size, life, sprite, aspect = 1) { params[i * 4] = size; params[i * 4 + 1] = life; params[i * 4 + 2] = sprite; params[i * 4 + 3] = aspect; },
    color(hex, k = 1) { COL.set(hex); color[i * 3] = COL.r * k; color[i * 3 + 1] = COL.g * k; color[i * 3 + 2] = COL.b * k; },
  };
  for (i = 0; i < count; i++) { params[i * 4] = 1; params[i * 4 + 1] = 1; params[i * 4 + 3] = 1; color[i * 3] = color[i * 3 + 1] = color[i * 3 + 2] = 1; spec.fill(i, P); }

  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origin, 3));
  g.setAttribute('aVel', new THREE.InstancedBufferAttribute(vel, 3));
  g.setAttribute('aColor', new THREE.InstancedBufferAttribute(color, 3));
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  g.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 4));
  g.instanceCount = count;

  // the bounds: every instance's path (its start, its apex or middle, its end), widened by its sway and its size
  const follows = spec.bounds === 'camera' || o.mode === 'wrap';
  let sphere;
  if (follows) sphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  else if (spec.bounds) sphere = new THREE.Sphere(new THREE.Vector3(spec.bounds.x, spec.bounds.y, spec.bounds.z), spec.bounds.r);
  else {
    const box = new THREE.Box3(), q = new THREE.Vector3(); let pad = 0;
    for (let k = 0; k < count; k++) {
      const ox = origin[k * 3], oy = origin[k * 3 + 1], oz = origin[k * 3 + 2], vx = vel[k * 3], vy = vel[k * 3 + 1], vz = vel[k * 3 + 2], life = params[k * 4 + 1];
      pad = Math.max(pad, params[k * 4] * Math.max(o.grow[0], o.grow[1]) * Math.max(1, params[k * 4 + 3]));
      if (o.mode === 'ballistic') {
        const T = life * o.duty;
        for (const a of [0, 0.25, 0.5, 0.75, 1]) { const t = a * T; box.expandByPoint(q.set(ox + (vx + o.wind[0]) * t, oy + (vy + o.wind[1]) * t - 0.5 * o.gravity * t * t, oz + (vz + o.wind[2]) * t)); }
      } else if (o.mode === 'orbit') { box.expandByPoint(q.set(ox - Math.abs(vx) * 1.2, oy - Math.abs(vy), oz - Math.abs(vz) * 1.2)); box.expandByPoint(q.set(ox + Math.abs(vx) * 1.2, oy + Math.abs(vy), oz + Math.abs(vz) * 1.2)); }
      else box.expandByPoint(q.set(ox, oy, oz));
    }
    sphere = box.getBoundingSphere(new THREE.Sphere());
    sphere.radius += pad + o.sway[0] * 1.5 + Math.hypot(o.jitter[0], o.jitter[1], o.jitter[2]) / 2;
    g.boundingBox = box.expandByScalar(pad + o.sway[0] * 1.5);
  }
  g.boundingSphere = sphere;

  const m = materialOf(spec), mesh = new THREE.Mesh(g, m);
  mesh.name = 'particles:' + (spec.kind || o.mode);
  mesh.frustumCulled = !follows; mesh.castShadow = false; mesh.receiveShadow = false; mesh.matrixAutoUpdate = false;
  mesh.renderOrder = spec.renderOrder ?? 6;   // after the scene's other transparent pieces (clouds, lamp glows): nothing here writes depth
  mesh.userData.particles = { kind: spec.kind || o.mode, mode: o.mode, count, blend: o.blend === 'additive' ? 'additive' : 'alpha', oneShot: !!o.oneShot };
  // what race.js cullDecor reads instead of measuring the quad: the emitter's sphere (a camera cloud is never out of reach)
  mesh.userData.reach = { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, r: sphere.radius, top: follows ? Infinity : sphere.center.y + sphere.radius, hidden: false };
  if (o.oneShot) { mesh.visible = false; m.uniforms.uStart.value = Infinity; }
  /** Start a one-shot at `time` (the particles' clock by default): one uniform, and the emitter is drawn from then on. */
  mesh.start = (time = TIME.value) => { m.uniforms.uStart.value = time; mesh.visible = true; };
  let gone = false;
  mesh.dispose = () => { if (gone) return; gone = true; g.dispose(); m.dispose(); if (mesh.parent) mesh.parent.remove(mesh); };
  return mesh;
}

// ---------- The kinds ----------
// Each kind turns a short description -- how many, where (spots), which colours -- into a raw spec. A spot is a
// plain { x, y, z, ... } in world units; what else it carries depends on the kind (documented with each).
const TAU = Math.PI * 2;
const TRICOLORE = [0x2f55c7, 0xf6f1e4, 0xe63946, 0x2f55c7, 0xf6f1e4, 0xe63946, 0xf2c14e];
const AUTUMN = [0xc8742a, 0xd99a2b, 0xa8501e, 0x8a5a22, 0xe0b040, 0xb5651d, 0x9a3b1a];
const PETALS = [0xe36f8a, 0xf2a6c0, 0xd95f5f, 0xfbe3ea, 0xf2c14e, 0xe890b0];
const PAPERS = [0xfffdf5, 0xf6f1e4, 0xffffff, 0xf2e6c8, 0xdfe8f5, 0xf7d9d9];

/** A point in spot `s`'s footprint: a disc of radius s.r, or a rectangle of half sizes s.hx by s.hz turned s.rot. */
function within(s, rng) {
  if (s.hx != null) { const u = rng.range(-s.hx, s.hx), w = rng.range(-s.hz, s.hz), c = Math.cos(s.rot || 0), n = Math.sin(s.rot || 0); return [s.x + u * c + w * n, s.z - u * n + w * c]; }
  const a = rng() * TAU, r = Math.sqrt(rng()) * (s.r ?? 1);
  return [s.x + Math.cos(a) * r, s.z + Math.sin(a) * r];
}

/** A looping fall over the spots' footprints: from s.h above the ground (s.y) down to it. */
function falling(o, rng, { sprites, colours, size, aspect, fall, sway, spin, tumble, opacity = 1, far = [110, 170] }) {
  const spots = o.spots;
  return {
    mode: 'ballistic', blend: 'alpha', sway, spin, tumble, opacity, far, fade: [0.06, 0.93], wind: o.wind ?? [0.5, 0, 0.3],
    fill(i, P) {
      const s = spots[i % spots.length], [x, z] = within(s, rng), speed = rng.range(fall[0], fall[1]), drop = (s.h ?? 12) * rng.range(0.55, 1);
      P.origin(x, s.y + drop, z); P.vel(rng.range(-0.3, 0.3), -speed, rng.range(-0.3, 0.3));
      P.seed(rng(), rng(), rng(), rng()); P.params(rng.range(size[0], size[1]), drop / speed, rng.pick(sprites), aspect); P.color(rng.pick(o.colours ?? colours), rng.range(0.85, 1));
    },
  };
}

/** A cloud wrapped round the camera: `box` metres, `offset` from the eye. */
function cloud(o, rng, { box, offset, sprites, colours, size, aspect = 1, speed, sway = [0, 1], spin = 0, tumble = 0, blend = 'alpha', stretch = false, opacity = 1, blink = 0, wind = [0, 0, 0], near }) {
  return {
    mode: 'wrap', blend, box, boxOffset: offset, sway, spin, tumble, stretch, opacity, blink, wind: o.wind ?? wind, far: [1e5, 2e5], ...(near ? { near } : {}),
    fill(i, P) {
      P.origin(rng() * box[0], rng() * box[1], rng() * box[2]); P.vel(rng.range(-speed[0], speed[0]), rng.range(-speed[1], speed[1]), rng.range(-speed[2], speed[2]));
      P.seed(rng(), rng(), rng(), rng()); P.params(rng.range(size[0], size[1]), 1, rng.pick(sprites), aspect); P.color(rng.pick(o.colours ?? colours), rng.range(0.85, 1));
    },
  };
}

/** Birds wheeling round the spots: s.r the circle's radius, s.h its height over s.y. */
function birds(o, rng, { colours, size, speed, flap, bob, spread }) {
  const spots = o.spots;
  return {
    mode: 'orbit', blend: 'alpha', flap, far: [220, 320], near: [1, 4], maxScreen: 0.12,
    fill(i, P) {
      const s = spots[i % spots.length], r = (s.r ?? 20) * rng.range(spread[0], spread[1]), w = rng.range(speed[0], speed[1]) * (rng() < 0.5 ? 1 : -1);
      P.origin(s.x + rng.range(-2, 2), s.y + (s.h ?? 14) + rng.range(-2, 3), s.z + rng.range(-2, 2)); P.vel(r, rng.range(bob[0], bob[1]), r * rng.range(0.7, 1));
      P.seed(rng(), rng(), rng(), rng()); P.params(rng.range(size[0], size[1]), w, SPRITES.birdUp, 1); P.color(rng.pick(o.colours ?? colours), rng.range(0.8, 1));
    },
  };
}

/** The kinds createEmitter knows: (options, rng) -> raw spec. */
const KINDS = {
  /** Tricolour confetti drifting down over the spots ({ x, y, z, r | hx, hz, rot, h }). */
  confetti: (o, rng) => falling(o, rng, { sprites: [SPRITES.confetti], colours: TRICOLORE, size: [0.26, 0.4], aspect: 0.62, fall: [1.5, 2.6], sway: [0.7, 1.9], spin: 4, tumble: 7, far: [70, 115] }),
  /** Autumn leaves falling round the camera, swaying and turning over. */
  leaves: (o, rng) => cloud(o, rng, { box: [72, 14, 72], offset: [0, 1.6, 0], sprites: [SPRITES.leaf, SPRITES.leafLobed], colours: AUTUMN, size: [0.4, 0.62], speed: [0.5, 0.4, 0.5], sway: [1.2, 1.2], spin: 2.2, tumble: 3.2, wind: [0.9, -1.5, 0.4] }),
  /** Petals drifting down round the camera, low and slow. */
  petals: (o, rng) => cloud(o, rng, { box: [52, 9, 52], offset: [0, -0.8, 0], sprites: [SPRITES.petal], colours: PETALS, size: [0.24, 0.36], speed: [0.4, 0.25, 0.4], sway: [0.9, 1.1], spin: 2.6, tumble: 4, wind: [0.7, -0.85, 0.3] }),
  /** Tracts and order papers tumbling in the wind, round the camera. */
  papers: (o, rng) => cloud(o, rng, { box: [104, 13, 104], offset: [0, 2, 0], sprites: [SPRITES.paper], colours: PAPERS, size: [0.42, 0.62], aspect: 1.38, speed: [1.6, 0.25, 1.6], sway: [1.3, 0.9], spin: 2.4, tumble: 3.4, wind: [3.4, 0, 1.2] }),
  /** Fireflies drifting and blinking round the camera, near the ground. */
  fireflies: (o, rng) => cloud(o, rng, { box: [64, 6, 64], offset: [0, -2.6, 0], sprites: [SPRITES.soft], colours: [0xd8ff7a, 0xf2ff9a, 0xb8f060], size: [0.3, 0.46], speed: [0.35, 0.1, 0.35], sway: [1.4, 0.45], blend: 'additive', blink: 2.4 }),
  /** Dust and pine needles blown across the road: streaks along the wind. */
  dust: (o, rng) => cloud(o, rng, { box: [70, 8, 70], offset: [0, -1.6, 0], sprites: [SPRITES.streak], colours: [0xe8d8b0, 0xd9c394, 0xf2e6c8, 0xb8a070], size: [0.12, 0.22], aspect: 6, speed: [1.5, 0.3, 1.5], sway: [0.5, 1.6], stretch: true, opacity: 0.62, wind: [-11, 0, 5] }),
  /** Rain round the camera: streaks along the fall. */
  rain: (o, rng) => cloud(o, rng, { box: [38, 24, 38], offset: [0, 5, 0], sprites: [SPRITES.streak], colours: [0xffffff, 0xe6eef6, 0xf4f8fc], size: [0.1, 0.17], aspect: 15, speed: [0.4, 2.5, 0.4], stretch: true, opacity: 0.62, wind: [2.2, -24, 0.8], near: [0.8, 3] }),
  /**
   * Fountain jets: each spot { x, y, z, h (the jet's height), r (how far out it lands), dx, dz (a lean, optional) } throws
   * droplets up that fall back to its own level.
   */
  fountain(o, rng) {
    const spots = o.spots, G0 = 9.8;
    return {
      mode: 'ballistic', blend: 'alpha', gravity: G0, grow: [0.7, 1.7], fade: [0.04, 0.72], opacity: o.opacity ?? 0.9, far: [380, 560], maxScreen: 0.08,
      fill(i, P) {
        const s = spots[i % spots.length], vy = Math.sqrt(2 * G0 * (s.h ?? 4)) * rng.range(0.86, 1), T = 2 * vy / G0, a = rng() * TAU, out = (s.r ?? 0.6) * Math.sqrt(rng()) / T;
        P.origin(s.x, s.y, s.z); P.vel((s.dx ?? 0) / T + Math.cos(a) * out, vy, (s.dz ?? 0) / T + Math.sin(a) * out);
        P.seed(rng(), rng(), rng(), rng()); P.params(rng.range(0.45, 0.85) * (s.size ?? 1), T, rng() < 0.7 ? SPRITES.soft : SPRITES.droplet, 1); P.color(rng.pick(o.colours ?? [0xffffff, 0xeaf4ff, 0xd8ecff]), 1);
      },
    };
  },
  /** Sea spray: each spot { x, y, z, h, r } bursts on its own wave, every few seconds. */
  spray(o, rng) {
    const spots = o.spots, G0 = 9.8, waves = spots.map(() => ({ ph: rng(), period: rng.range(3.4, 5.2) }));
    return {
      mode: 'ballistic', blend: 'alpha', gravity: G0, duty: 0.42, grow: [0.6, 2.6], fade: [0.05, 0.5], opacity: o.opacity ?? 0.8, far: [260, 380], maxScreen: 0.12,
      fill(i, P) {
        const k = i % spots.length, s = spots[k], w = waves[k], vy = Math.sqrt(2 * G0 * (s.h ?? 6)) * rng.range(0.35, 1), a = rng() * TAU, out = (s.r ?? 3) * rng.range(0.1, 0.6);
        P.origin(s.x + rng.range(-1.5, 1.5), s.y, s.z + rng.range(-1.5, 1.5)); P.vel(Math.cos(a) * out, vy, Math.sin(a) * out);
        P.seed((w.ph + rng.range(0, 0.05)) % 1, rng(), rng(), rng()); P.params(rng.range(2, 4) * (s.size ?? 1), w.period, rng() < 0.6 ? SPRITES.soft : SPRITES.puff, 1); P.color(rng.pick(o.colours ?? [0xffffff, 0xf2f8ff, 0xe2f0fa]), 1);
      },
    };
  },
  /** Steam rising from the spots (café tables, chimneys), growing and thinning. */
  steam(o, rng) {
    const spots = o.spots;
    return {
      mode: 'ballistic', blend: 'alpha', grow: [0.3, 1.6], fade: [0.12, 0.35], opacity: o.opacity ?? 0.55, wind: o.wind ?? [0.5, 0, 0.2], sway: [0.25, 1.2], spin: 0.5, far: [150, 220], near: [1.5, 5], maxScreen: 0.12,
      fill(i, P) {
        const s = spots[i % spots.length];
        P.origin(s.x + rng.range(-0.25, 0.25), s.y, s.z + rng.range(-0.25, 0.25)); P.vel(rng.range(-0.12, 0.12), rng.range(0.8, 1.4) * (s.size ?? 1), rng.range(-0.12, 0.12));
        P.seed(rng(), rng(), rng(), rng()); P.params(rng.range(1.1, 1.8) * (s.size ?? 1), rng.range(3.2, 5), rng() < 0.5 ? SPRITES.puff : SPRITES.puff2, 1); P.color(rng.pick(o.colours ?? [0xffffff, 0xf2f2f2, 0xe6e6ea]), 1);
      },
    };
  },
  /** Mist lying over water: big soft sprites drifting across the spots ({ x, y, z, r }). */
  mist(o, rng) {
    const spots = o.spots;
    return {
      mode: 'ballistic', blend: 'alpha', grow: [0.8, 1.25], fade: [0.3, 0.7], opacity: o.opacity ?? 0.15, far: [150, 240], near: [10, 34], maxScreen: 0.25, wind: o.wind ?? [0.5, 0, 0.1],
      fill(i, P) {
        // each sprite stands on the ground it lies over: its lower edge, where the puff has faded out, never cuts into it
        const s = spots[i % spots.length], [x, z] = within(s, rng), size = rng.range(14, 24);
        P.origin(x, s.y + size * 0.5 * 1.25 / 2 + rng.range(0, 0.8), z); P.vel(rng.range(-0.3, 0.3), rng.range(0, 0.05), rng.range(-0.3, 0.3));
        P.seed(rng(), rng(), rng(), rng()); P.params(size, rng.range(14, 22), rng() < 0.5 ? SPRITES.puff : SPRITES.puff2, 0.5); P.color(rng.pick(o.colours ?? [0xffffff, 0xeef2f6]), 1);
      },
    };
  },
  /** Gulls wheeling high and slow. */
  gulls: (o, rng) => birds(o, rng, { colours: [0xffffff, 0xf2f2f2, 0xdcdfe4], size: [1.9, 2.6], speed: [0.16, 0.3], flap: 1.7, bob: [0.8, 2.2], spread: [0.5, 1.1] }),
  /** Pigeons circling low and fast. */
  pigeons: (o, rng) => birds(o, rng, { colours: [0x8a8a92, 0x6a6a74, 0x9a98a4, 0x777a88], size: [0.8, 1.1], speed: [0.55, 0.95], flap: 5.5, bob: [0.5, 1.4], spread: [0.45, 1.1] }),
  /** Camera flashes at fixed points ({ x, y, z }): on for a few hundredths of each one's period. */
  flashes(o, rng) {
    const spots = o.spots;
    return {
      mode: 'flash', blend: 'additive', far: [170, 240], near: [1, 3], maxScreen: 0.2, opacity: o.opacity ?? 1,
      fill(i, P) {
        const s = spots[i % spots.length];
        P.origin(s.x, s.y, s.z); P.seed(rng(), rng(), rng(), rng()); P.params(rng.range(1.5, 2.6) * (o.size ?? 1), rng.range(0.14, 0.42), SPRITES.star, 1); P.color(rng.pick(o.colours ?? [0xffffff, 0xeaf2ff, 0xfff6e0]), 1);
      },
    };
  },
  /** Confetti cannons, a one-shot: each spot { x, y, z, dx, dz } fires a plume up and along (dx, dz). */
  cannon(o, rng) {
    const spots = o.spots;
    return {
      mode: 'ballistic', blend: 'alpha', oneShot: true, cycles: o.cycles ?? 2, gravity: 5.5, drag: 1.5, sway: [0.8, 2.2], spin: 5, tumble: 8, fade: [0.01, 0.8], far: [160, 230],
      fill(i, P) {
        const s = spots[i % spots.length], a = rng() * TAU, out = rng.range(0, 7), up = rng.range(16, 30);
        P.origin(s.x, s.y, s.z); P.vel((s.dx ?? 0) * rng.range(4, 12) + Math.cos(a) * out, up, (s.dz ?? 0) * rng.range(4, 12) + Math.sin(a) * out);
        P.seed(rng.range(0, 0.12), rng(), rng(), rng()); P.params(rng.range(0.22, 0.36), rng.range(3.6, 4.6), SPRITES.confetti, 0.62); P.color(rng.pick(o.colours ?? TRICOLORE), rng.range(0.9, 1));
      },
    };
  },
  /** Fireworks, a one-shot: `shells` bursts over the spots ({ x, y, z, r, h }), each one a sphere of sparks in one colour. */
  fireworks(o, rng) {
    const spots = o.spots, shells = Math.max(1, o.shells ?? 6), per = Math.max(1, Math.floor(o.count / shells));
    const S = []; for (let k = 0; k < shells; k++) { const s = spots[k % spots.length]; S.push({ x: s.x, y: s.y + (s.h ?? 30), z: s.z, ph: k / shells + rng.range(0, 0.06), id: rng(), life: rng.range(1.7, 2.3), c: rng.pick(o.colours ?? [0x6f9bff, 0xffffff, 0xff5a66, 0xffd34d, 0xff9a3a]), v: rng.range(26, 36), r: s.r ?? 30 }); }
    return {
      mode: 'ballistic', blend: 'additive', oneShot: true, cycles: o.cycles ?? 3, gravity: 3.2, drag: 1.6, grow: [1.2, 0.5], fade: [0.01, 0.35], blink: 0, jitter: [S[0].r * 2, 12, S[0].r * 2], far: [400, 600], maxScreen: 0.1,
      fill(i, P) {
        const s = S[Math.min(shells - 1, Math.floor(i / per))], u = rng() * 2 - 1, a = rng() * TAU, q = Math.sqrt(1 - u * u), v = s.v * rng.range(0.82, 1);
        P.origin(s.x, s.y, s.z); P.vel(Math.cos(a) * q * v, u * v, Math.sin(a) * q * v);
        P.seed(s.ph % 1, rng(), rng(), s.id); P.params(rng.range(1.3, 2.1), s.life, SPRITES.spark, 1); P.color(s.c, rng.range(1, 1.5));
      },
    };
  },
};
/** The kinds that are clouds round the camera: they take no spots. */
export const CLOUDS = Object.freeze(['papers', 'leaves', 'petals', 'fireflies', 'dust', 'rain']);
/** The kinds createEmitter builds. */
export const PARTICLE_KINDS = Object.freeze(Object.keys(KINDS));

/**
 * One emitter of a known kind (PARTICLE_KINDS): `count` instances over `spots` (world { x, y, z, ... }; the camera
 * clouds, CLOUDS, take none), with optional `colours` (hex list), `tint` ([r, g, b]: the
 * light the particles stand in), `wind` ([x, y, z] m/s), `opacity`, `blend`, `seed`, and any uniform of the raw spec
 * to override. Returns the emitter (an Object3D with dispose()), or null headless, without spots, or with a count of 0.
 */
export function createEmitter({ kind, count, spots = null, seed = 1, ...rest }) {
  const make = KINDS[kind];
  if (!make) throw new Error('particles: unknown kind "' + kind + '"');
  if (headless || !(count > 0)) return null;
  const cloudKind = CLOUDS.includes(kind);
  if (!cloudKind && !(spots && spots.length)) return null;
  const spec = make({ count, spots, ...rest }, particleRng(seed));
  const over = {}; for (const k of Object.keys(DEFAULTS)) if (rest[k] !== undefined) over[k] = rest[k];
  if (rest.blend) over.blend = rest.blend;
  return createEmitterRaw({ ...spec, ...over, kind, count, renderOrder: rest.renderOrder });
}
