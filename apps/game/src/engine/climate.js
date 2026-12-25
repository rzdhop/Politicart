// The circuits' climates: what the sky, the light and the air look like on
// a race (DEC-051). Six presets -- dawn, noon, golden, dusk, night,
// overcast -- each a sky gradient, a sun (colour, strength, where it stands),
// hemisphere and ambient light, fog, clouds, whether the street lamps are
// lit, and for overcast a cosmetic rain. applyClimate builds all of it into
// a race scene: the lights, the sky dome, the sun or moon disc, the drifting
// clouds (which used to be track.js's cloudsAndSky), the lamps' glow and
// the karts' headlights at night.
//
// Rules this module keeps:
//
// - The race keeps its legacy pipeline (DEC-043): no tone mapping, no sRGB
//   output, legacy light units. `noon` is the race exactly as it was lit
//   before climates existed.
// - Every climate builds the same lights, in number and in type (one
//   hemisphere, one ambient, one directional sun): three's programs are
//   compiled against the light count, so a climate that added a light
//   would recompile every material of the race (PLAN A.4). Nothing here
//   adds a point light, ever: the lamps and the headlights glow with
//   additive, unlit quads.
// - Headless-safe (DEC-014): every texture goes through canvasTexture, no
//   DOM is touched, and the glows are plain meshes the server never sees.
// - What it allocates per race is registered with disposable(), so
//   race.js disposeScene frees it with the scene.
// - The weather changes during a race (owner decision D14, weather.js):
//   applyClimate builds everything the race's plan will show -- the lamps'
//   glow and the rain at zero strength when the race reaches night or rain
//   later -- and updateWeather(t) only writes colours, intensities, opacities
//   and uniforms on those objects. Nothing is built, no texture uploaded, no
//   light added and no shader define changed after the build, so a change of
//   weather compiles nothing.
import * as THREE from './three.js';

import { mergeByMaterial } from './geo.js';
import { canvasTexture } from './primitives.js';
import { G, SHADOWS, disposable } from './state.js';
import { rand } from './util.js';
import { planOfKeys, steadyPlan, weatherAt } from './weather.js';

/** The sun's distance from the followed kart, the legacy (120, 200, 80) offset's length. */
const SUN_RANGE = 246.6;

/**
 * The sun's shadow box: SHADOW_HALF metres either side of a point SHADOW_AHEAD metres in front of the race camera, on a
 * map SHADOW_MAP texels a side. The box used to reach 110 m all round the followed kart on 2,048 texels, as far behind
 * the camera as ahead of it. This one keeps the same texel on the ground (0.108 m, so the same soft edge) and reaches
 * at least 145 m ahead, 35 m behind and 70 m to either side of the camera: two thirds of the area, of the casters in
 * it and of the map to fill and to keep.
 */
export const SHADOW_HALF = 90, SHADOW_AHEAD = 55, SHADOW_MAP = 1664;

const SX = new THREE.Vector3(), SY = new THREE.Vector3(), SZ = new THREE.Vector3(), ST = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
/**
 * Aim the sun's shadow box at (x, y, z), the light keeping its offset `off` from the point it looks at (so its
 * direction never changes). The point is first moved onto the shadow map's own grid: to a whole number of texels
 * along the light's right and up axes (the ones three's lookAt gives the shadow camera). The box then only ever
 * moves by whole texels, every still caster falls on the same texels frame after frame, and the shadows' edges no
 * longer crawl as the kart drives.
 */
export function aimSun(sun, off, x, y, z) {
  const cam = sun.shadow.camera, texel = (cam.right - cam.left) / sun.shadow.mapSize.x;
  SZ.set(off.x, off.y, off.z).normalize(); SX.crossVectors(UP, SZ);
  if (SX.lengthSq() < 1e-8) SX.set(1, 0, 0); else SX.normalize();   // a sun straight overhead: any horizontal axis
  SY.crossVectors(SZ, SX); ST.set(x, y, z);
  const a = ST.dot(SX), b = ST.dot(SY);
  ST.addScaledVector(SX, Math.round(a / texel) * texel - a).addScaledVector(SY, Math.round(b / texel) * texel - b);
  sun.target.position.copy(ST); sun.position.set(ST.x + off.x, ST.y + off.y, ST.z + off.z); sun.target.updateMatrixWorld();
}

/**
 * The presets. `sky` is the dome's gradient, top to horizon (three stops);
 * `sun` its colour, intensity, elevation and azimuth in degrees (azimuth
 * from +z towards +x, as the legacy offset); `hemi` [sky, ground,
 * intensity]; `ambient` [colour, intensity]; `fog` colour and distances;
 * `clouds` how many, their tint, opacity and height band; `disc` the sun's
 * (or moon's) colour and radius, null for none; `lampsOn` whether the
 * street lamps glow and the karts light their headlights; `rain` a cosmetic
 * streak cylinder around the player; `stars` on the dome.
 */
export const CLIMATES = Object.freeze({
  dawn: Object.freeze({ name: 'Aube', sky: [0x6e86c4, 0xd9a9a0, 0xf5d7b8], sun: { color: 0xffc89a, intensity: 0.95, elevation: 16, azimuth: 100 }, hemi: [0xe6d8e8, 0x4f5a3c, 0.5], ambient: [0xffffff, 0.18], fog: { color: 0xe8d2c4, near: 120, far: 520 }, clouds: { count: 12, tint: 0xffd9cc, opacity: 0.9, y: [110, 170] }, disc: { color: 0xffd9a0, r: 30 }, lampsOn: false, rain: false, stars: false }),
  noon: Object.freeze({ name: 'Midi', sky: [0x3f7fd0, 0x8fb8e6, 0xc9dff2], sun: { color: 0xfff4d6, intensity: 1.15, elevation: 54.2, azimuth: 56.3 }, hemi: [0xdfefff, 0x55663a, 0.55], ambient: [0xffffff, 0.15], fog: { color: 0xc9dff2, near: 220, far: 700 }, clouds: { count: 16, tint: 0xffffff, opacity: 0.92, y: [120, 190] }, disc: { color: 0xfff7d0, r: 28 }, lampsOn: false, rain: false, stars: false }),
  golden: Object.freeze({ name: 'Heure dorée', sky: [0x4c6fb5, 0xe8a872, 0xf7cf9a], sun: { color: 0xffb866, intensity: 1.1, elevation: 20, azimuth: 250 }, hemi: [0xf2d7b0, 0x5a4e34, 0.5], ambient: [0xffe2c0, 0.16], fog: { color: 0xf1cfa6, near: 200, far: 650 }, clouds: { count: 12, tint: 0xffd8b0, opacity: 0.9, y: [110, 180] }, disc: { color: 0xffd27a, r: 34 }, lampsOn: false, rain: false, stars: false }),
  dusk: Object.freeze({ name: 'Crépuscule', sky: [0x2a2f6e, 0xb35d7a, 0xf2a070], sun: { color: 0xff9a66, intensity: 0.75, elevation: 12, azimuth: 265 }, hemi: [0xc9a0c8, 0x3a3348, 0.5], ambient: [0xd0b0e0, 0.2], fog: { color: 0xd9a0a0, near: 160, far: 600 }, clouds: { count: 10, tint: 0xe9a8b8, opacity: 0.85, y: [110, 170] }, disc: { color: 0xffb070, r: 36 }, lampsOn: true, rain: false, stars: false }),
  night: Object.freeze({ name: 'Nuit', sky: [0x05081a, 0x0e1a3e, 0x263a66], sun: { color: 0x9fb4e8, intensity: 0.35, elevation: 50, azimuth: 200 }, hemi: [0x3a4a7a, 0x101420, 0.35], ambient: [0x7080b0, 0.22], fog: { color: 0x121a33, near: 90, far: 420 }, clouds: { count: 6, tint: 0x3a4766, opacity: 0.7, y: [130, 190] }, disc: { color: 0xe8eefc, r: 14 }, lampsOn: true, rain: false, stars: true }),
  overcast: Object.freeze({ name: 'Ciel couvert', sky: [0x7d8792, 0xa9b1ba, 0xc5cad0], sun: { color: 0xdfe5ec, intensity: 0.55, elevation: 48, azimuth: 56.3 }, hemi: [0xcdd3da, 0x55605a, 0.6], ambient: [0xffffff, 0.3], fog: { color: 0xbfc6cc, near: 140, far: 520 }, clouds: { count: 26, tint: 0x9aa3ad, opacity: 0.95, y: [95, 150] }, disc: null, lampsOn: false, rain: true, stars: false }),
});

/** The climate ids, in the presets' order. */
export const CLIMATE_IDS = Object.freeze(Object.keys(CLIMATES));

/** The climate a race on `track` gets: the layout's pick (stage 1), else the track's first allowed, else noon. */
export function pickClimate(track) { return G.layout?.climate ?? track?.climates?.[0] ?? 'noon'; }

/** The sun's offset from the followed kart for a preset's elevation and azimuth (degrees). */
export function sunOffset(sun) {
  const el = sun.elevation * Math.PI / 180, az = sun.azimuth * Math.PI / 180;
  return { x: SUN_RANGE * Math.cos(el) * Math.sin(az), y: SUN_RANGE * Math.sin(el), z: SUN_RANGE * Math.cos(el) * Math.cos(az) };
}

/**
 * The test-only capture switch: `?weathercapture=1` in the page's URL lets a
 * capture script set `window.__weather = { keys, t }` before a race: `keys`
 * (weather.js keys, optional) replace the race's plan, and `t` (optional,
 * seconds) holds the sky at that instant of it whatever the race clock says,
 * so a screenshot on a software rasteriser shows a chosen moment of a chosen
 * change. Nothing in the game links to it or sets it.
 */
const CAPTURE = typeof location !== 'undefined' && /(?:^|[?&])weathercapture=1(?:&|$)/.test(location.search || '');
const captured = () => (CAPTURE && typeof window !== 'undefined' && window.__weather) || null;
/** The plan a race built here follows: its layout's (layout.js), or none that changes. */
const planOf = id => (Array.isArray(captured()?.keys) ? planOfKeys(captured().keys) : G.layout?.weather && G.layout.climate === id ? G.layout.weather : steadyPlan(id));

/**
 * Light `scene` for a climate and hang its sky on it: the three lights
 * (the sun with the race's shadow setup), the dome, the disc, the clouds,
 * the lamps' glow (from the heads the decor registered in G.lamps, so call
 * it after buildTrack) and the rain, for a race whose weather shows them at
 * any time. `plan` is the race's weather (weather.js): the scene is built
 * for all of it and shows its start; updateWeather moves it along. Sets
 * G.sun, G.sunOffset (updateCamera keeps the sun that far from the point
 * its shadow box is aimed at, aimSun), G.climate (the preset at the start,
 * with `lampsOn` and `rain` true when the plan ever needs them: what to
 * build) and G.weather (the live state). Returns { sun, id, preset }. An
 * unknown id is noon.
 */
/** The presets' intensities are r128's legacy units: r155+ wants them times pi for the same picture. */
export const LEGACY = Math.PI;
export function applyClimate(scene, track, climateId = pickClimate(track), plan = planOf(CLIMATES[climateId] ? climateId : 'noon')) {
  const id = CLIMATES[climateId] ? climateId : 'noon', c = CLIMATES[id];
  const all = plan.keys.map(k => CLIMATES[k.climate] ?? CLIMATES.noon);
  scene.background = new THREE.Color(c.fog.color); scene.fog = new THREE.Fog(c.fog.color, c.fog.near, c.fog.far);
  // A circuit of pale surfaces (Versailles' raked gravel and lawns) burns out under a preset tuned on asphalt:
  // `track.dim[id]` scales the three lights of that climate there, and leaves the sky and the fog alone.
  const dim = track?.dim?.[id] ?? 1;
  const hemi = new THREE.HemisphereLight(c.hemi[0], c.hemi[1], c.hemi[2] * dim * LEGACY); scene.add(hemi);
  const ambient = new THREE.AmbientLight(c.ambient[0], c.ambient[1] * dim * LEGACY); scene.add(ambient);
  const sun = new THREE.DirectionalLight(c.sun.color, c.sun.intensity * dim * LEGACY), off = sunOffset(c.sun);
  sun.position.set(off.x, off.y, off.z); scene.add(sun); scene.add(sun.target);
  sun.castShadow = SHADOWS(); sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP); const sc = sun.shadow.camera; sc.left = -SHADOW_HALF; sc.right = SHADOW_HALF; sc.top = SHADOW_HALF; sc.bottom = -SHADOW_HALF; sc.near = 10; sc.far = 500; sun.shadow.bias = -0.0006;
  G.sun = sun; G.sunOffset = off; G.climate = { id, ...c, lampsOn: plan.needs.night, rain: plan.needs.rain };
  const sky = skyDome(scene, c);
  // one disc for the race, the largest any of its skies shows (scaled down, to nothing under an overcast one)
  const discR = Math.max(0, ...all.map(x => x.disc?.r ?? 0));
  let disc = null;
  if (discR > 0) { disc = new THREE.Mesh(new THREE.SphereGeometry(discR, 16, 16), disposable(new THREE.MeshBasicMaterial({ color: (c.disc ?? all.find(x => x.disc).disc).color, fog: false }))); disc.name = 'disc'; scene.add(disc); }
  const puffs = clouds(scene, { ...c.clouds, count: Math.max(...all.map(x => x.clouds.count)) });
  G.weather = {
    plan, track, a: null, b: null, k: -1, night: plan.needs.night ? 1 : 0, rain: plan.needs.rain ? 1 : 0, wet: -1, frames: 0, settled: false,
    hemi, ambient, sun, sky, disc, discR, clouds: puffs, glows: [], rain3d: null, haze: new THREE.Color(c.fog.color), light: 1,
  };
  lightLamps(scene);
  if (plan.needs.rain) G.weather.rain3d = rain(scene);
  updateWeather(0);
  return { sun, id, preset: c };
}

// ---------- The weather, moved along the race clock ----------
const C1 = new THREE.Color(), C2 = new THREE.Color();
/** `target` becomes the colour `k` of the way from hex `a` to hex `b`. */
const mixHex = (target, a, b, k) => (k <= 0 || a === b ? target.setHex(a) : target.copy(C1.setHex(a)).lerp(C2.setHex(b), k));
const mix = (a, b, k) => a + (b - a) * k;
/** An angle `k` of the way from `a` to `b` degrees, the short way round. */
const mixDeg = (a, b, k) => a + ((((b - a) % 360) + 540) % 360 - 180) * k;

/** A glow that follows the night (a lamp's, a headlight's): its material's opacity is its own times the night's strength. */
export function nightGlow(mesh) { G.weather?.glows.push({ mesh, base: mesh.material.opacity }); return mesh; }

/**
 * A material that glows after dark (a street wall's lit windows): its
 * emissiveIntensity is `base` times the night's strength, from now on. The
 * decor registers it while the circuit is built -- before the climate is
 * applied, or after it in a streamed race -- so it is set at once to the
 * night of this instant (a material kept for the session comes back with the
 * last race's value).
 */
export function nightMaterial(mat, base = 1) {
  if (!G.nightMats.some(m => m.mat === mat)) G.nightMats.push({ mat, base });
  mat.emissiveIntensity = base * (G.weather && G.weather.frames ? G.weather.night : 0);
  return mat;
}

/**
 * An object shown only after dark (`atNight`: fireflies) or only by day
 * (petals): the weather shows it when the night's strength is on its side
 * of a half. Registered by the decor like nightMaterial. It is drawn through
 * the race's first frames whatever the hour, so its program is compiled
 * before the race and not at the change.
 */
export function nightVisible(obj, atNight) {
  G.nightVis.push({ obj, atNight });
  if (G.weather && G.weather.frames >= 3) obj.visible = atNight === G.weather.night > 0.5;
  return obj;
}

/**
 * A material that stands for the far distance (the skyline's): the weather
 * writes its uniforms uHaze (the fog's colour of this instant), uLight (the
 * day's light, 1 at noon) and uNight (the night's strength). Registered by
 * the decor like nightMaterial, and set at once when the race is already lit.
 */
export function hazeMaterial(mat) {
  if (!G.hazeMats.includes(mat)) G.hazeMats.push(mat);
  if (G.weather && G.weather.frames) writeHaze(mat, G.weather);
  return mat;
}
function writeHaze(mat, w) { const u = mat.uniforms; u.uHaze.value.copy(w.haze); u.uLight.value = w.light; u.uNight.value = w.night; }

/** How dark and how smooth the rain makes the ground at its wettest (a share of the dry colour, and the roughness it reaches). */
export const WET_SHADE = 0.78, WET_ROUGHNESS = 0.42;

/**
 * Show the weather of race time `t` (seconds; G.time) on the scene
 * applyClimate built. Outside a change, and once the road has dried, it
 * returns at once; during one it writes about forty numbers. It builds
 * nothing.
 */
export function updateWeather(t) {
  const w = G.weather; if (!w) return;
  const hold = CAPTURE ? Number(captured()?.t) : NaN;
  const s = weatherAt(w.plan, Number.isFinite(hold) ? hold : t), primed = w.frames >= 3;
  if (w.settled && s.a === w.a && s.b === w.b && s.k === w.k && s.wet === w.wet) return;
  // settled once a pass has run after the priming frames: that pass hides what the start does not show
  w.frames++; w.settled = primed; w.a = s.a; w.b = s.b; w.k = s.k; w.night = s.night; w.rain = s.rain; w.wet = s.wet;
  const a = CLIMATES[s.a] ?? CLIMATES.noon, b = CLIMATES[s.b] ?? CLIMATES.noon, k = s.k;
  const dim = mix(w.track?.dim?.[s.a] ?? 1, w.track?.dim?.[s.b] ?? 1, k) * LEGACY;
  // the three lights: the same objects for the whole race
  mixHex(w.hemi.color, a.hemi[0], b.hemi[0], k); mixHex(w.hemi.groundColor, a.hemi[1], b.hemi[1], k); w.hemi.intensity = mix(a.hemi[2], b.hemi[2], k) * dim;
  mixHex(w.ambient.color, a.ambient[0], b.ambient[0], k); w.ambient.intensity = mix(a.ambient[1], b.ambient[1], k) * dim;
  mixHex(w.sun.color, a.sun.color, b.sun.color, k); w.sun.intensity = mix(a.sun.intensity, b.sun.intensity, k) * dim;
  const off = sunOffset({ elevation: mix(a.sun.elevation, b.sun.elevation, k), azimuth: mixDeg(a.sun.azimuth, b.sun.azimuth, k) });
  if (G.sunOffset) { G.sunOffset.x = off.x; G.sunOffset.y = off.y; G.sunOffset.z = off.z; }
  // the air
  const scene = G.scene ?? w.sun.parent;
  if (scene?.fog) { mixHex(scene.fog.color, a.fog.color, b.fog.color, k); scene.fog.near = mix(a.fog.near, b.fog.near, k); scene.fog.far = mix(a.fog.far, b.fog.far, k); if (scene.background?.isColor) scene.background.copy(scene.fog.color); }
  // the sky
  const u = w.sky.material.uniforms;
  mixHex(u.uTop.value, a.sky[0], b.sky[0], k); mixHex(u.uMid.value, a.sky[1], b.sky[1], k); mixHex(u.uHorizon.value, a.sky[2], b.sky[2], k);
  u.uStars.value = mix(a.stars ? 1 : 0, b.stars ? 1 : 0, k);
  if (w.disc) {
    const da = a.disc, db = b.disc, r = mix(da?.r ?? 0, db?.r ?? 0, k);
    w.disc.visible = r > 0.05;
    if (w.disc.visible) { mixHex(w.disc.material.color, (da ?? db).color, (db ?? da).color, k); w.disc.scale.setScalar(r / w.discR); w.disc.position.set(off.x, off.y, off.z).multiplyScalar(700 / SUN_RANGE); }
  }
  mixHex(w.clouds.material.color, a.clouds.tint, b.clouds.tint, k); w.clouds.material.opacity = mix(a.clouds.opacity, b.clouds.opacity, k);
  const shown = Math.round(mix(a.clouds.count, b.clouds.count, k));
  for (let i = 0; i < w.clouds.list.length; i++) w.clouds.list[i].visible = i < shown;
  // the night's glows (a glow hidden at the start is drawn through its first frames, so its program is compiled before the race)
  for (const m of G.nightMats) m.mat.emissiveIntensity = m.base * s.night;
  for (const v of G.nightVis) v.obj.visible = !primed || v.atNight === s.night > 0.5;
  // the far distance: the fog's colour, and the day's light measured on the sky's own (1 at noon, a fifth at night)
  if (scene?.fog) w.haze.copy(scene.fog.color); w.light = Math.max(0.18, Math.min(1.15, mix(a.hemi[2], b.hemi[2], k) / CLIMATES.noon.hemi[2]));
  for (const m of G.hazeMats) writeHaze(m, w);
  for (const g of w.glows) { g.mesh.material.opacity = g.base * s.night; if (g.mesh.name !== 'headlights') g.mesh.visible = s.night > 0.004 || !primed; }
  // the rain, and what it does to the ground
  if (w.rain3d) w.rain3d.set(s.rain, !primed);
  for (const m of G.wetMats) { m.mat.color.setHex(m.color).multiplyScalar(1 - (1 - WET_SHADE) * s.wet); m.mat.roughness = mix(m.roughness, WET_ROUGHNESS, s.wet); }
}

// ---------- The sky ----------
/**
 * The dome's radius round the origin: past every circuit's decor (the loops
 * drawn at scale 4.5 reach about 900 m, their landmarks further, DEC-061).
 * The race camera's far plane (render.js) reaches its far side from the loop.
 */
export const SKY_RADIUS = 1650;
let STARS = null;
/** The stars: white dots on black, in the upper half of the dome; one texture for the session, shown by the dome's uStars. */
const starMap = () => STARS || (STARS = canvasTexture(512, 256, (ctx, w, h) => {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  let s = 7; const nx = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  for (let i = 0; i < 320; i++) { const a = 0.35 + nx() * 0.65; ctx.fillStyle = 'rgba(255,255,255,' + a.toFixed(2) + ')'; ctx.fillRect(nx() * w, nx() * h * 0.55, nx() < 0.15 ? 2 : 1, 1); }
}));
/**
 * The dome: a gradient of three colours (top, then `mid` at 45 % of the way
 * down, then the horizon from 80 %) computed in its shader from uniforms, so
 * a change of weather uploads no texture; the stars come from one map of the
 * session, times uStars. The colours are written unconverted, as the race's
 * pipeline does everywhere (DEC-043).
 */
function skyDome(scene, c) {
  const mat = disposable(new THREE.ShaderMaterial({
    uniforms: { uTop: { value: new THREE.Color(c.sky[0]) }, uMid: { value: new THREE.Color(c.sky[1]) }, uHorizon: { value: new THREE.Color(c.sky[2]) }, uStars: { value: c.stars ? 1 : 0 }, uStarMap: { value: starMap() } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 uTop, uMid, uHorizon; uniform float uStars; uniform sampler2D uStarMap; varying vec2 vUv;\n'
      + 'void main() { float y = 1.0 - vUv.y; vec3 col = y < 0.45 ? mix(uTop, uMid, y / 0.45) : mix(uMid, uHorizon, clamp((y - 0.45) / 0.35, 0.0, 1.0));\n'
      + '  col += texture2D(uStarMap, vUv).rgb * uStars; gl_FragColor = vec4(col, 1.0); }',
    side: THREE.BackSide, fog: false, depthWrite: false,
  }));
  const sky = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 24, 12), mat);
  sky.name = 'sky'; scene.add(sky);
  return sky;
}

/** Drifting clouds: each a few flattened puffs folded into one mesh, moving east as a group. Returns their shared material and the list. */
function clouds(scene, { count, tint, opacity, y }) {
  const cm = disposable(new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity, fog: false })), list = [];
  for (let i = 0; i < count; i++) {
    const g = new THREE.Group(); g.name = 'cloud'; const n = 3 + Math.floor(Math.random() * 3);
    for (let j = 0; j < n; j++) { const s = new THREE.Mesh(new THREE.SphereGeometry(rand(7, 14), 10, 8), cm); s.position.set(j * 9 - n * 4, rand(-2, 3), rand(-4, 4)); s.scale.y = 0.55; g.add(s); }
    mergeByMaterial(g);
    g.position.set(rand(-1050, 1050), rand(y[0], y[1]), rand(-1050, 1050)); scene.add(g); list.push(g);
    G.animated.push(dt => { g.position.x += dt * 2.5; if (g.position.x > 1140) g.position.x = -1140; });
  }
  return { material: cm, list };
}

// ---------- Glows: unlit, additive quads ----------
let GLOW = null;
/** A soft white spot, alpha 1 at the centre to 0 at the rim; kept across races. */
const glowTex = () => GLOW || (GLOW = canvasTexture(64, 64, (c, w) => { const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, w, w); }));
const glowMat = (color, opacity, map = glowTex()) => disposable(new THREE.MeshBasicMaterial({ map, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));

/** One quad (a, b, c, d in world space, counter-clockwise) appended to flat position/uv/index arrays. */
function quad(pos, uv, idx, a, b, c, d) {
  const n = pos.length / 3; pos.push(...a, ...b, ...c, ...d); uv.push(0, 0, 1, 0, 1, 1, 0, 1); idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
}
const geometryOf = (pos, uv, idx) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g; };

/**
 * Light the street lamps: a crossed glow at every head the decor registered
 * (G.lamps, street.js lamp()) and a pool of light on the ground under it,
 * all the heads in one draw and all the pools in another. The heads' world
 * positions come from their matrices, so a head folded away on "légers"
 * (foldStill removes it from the scene after merging it) still counts.
 * Nothing in a race that never reaches dusk or night.
 */
export function lightLamps(scene) {
  // only the heads registered since the last call: a streamed race lights the decor's lamps once they are built (prebuild.js)
  const c = G.climate, fresh = c && c.lampsOn ? G.lamps.slice(c.lit || 0) : [];
  if (!fresh.length) return;
  c.lit = G.lamps.length;
  scene.updateMatrixWorld(true);
  const hp = [], hu = [], hi = [], pp = [], pu = [], pi = [], p = new THREE.Vector3(), R = 1.7, S = 7;
  for (const { head, rise } of fresh) {
    p.setFromMatrixPosition(head.matrixWorld);
    quad(hp, hu, hi, [p.x - R, p.y - R, p.z], [p.x + R, p.y - R, p.z], [p.x + R, p.y + R, p.z], [p.x - R, p.y + R, p.z]);
    quad(hp, hu, hi, [p.x, p.y - R, p.z - R], [p.x, p.y - R, p.z + R], [p.x, p.y + R, p.z + R], [p.x, p.y + R, p.z - R]);
    const y = p.y - rise + 0.42;
    quad(pp, pu, pi, [p.x - S, y, p.z + S], [p.x + S, y, p.z + S], [p.x + S, y, p.z - S], [p.x - S, y, p.z - S]);
  }
  const heads = new THREE.Mesh(geometryOf(hp, hu, hi), glowMat(0xffe2a0, 0.85)); heads.material.side = THREE.DoubleSide; heads.material.forceSinglePass = true; heads.name = 'lampGlow'; scene.add(heads);
  const pools = new THREE.Mesh(geometryOf(pp, pu, pi), glowMat(0xffd080, 0.35)); pools.name = 'lampPool'; scene.add(pools);
  // both follow the night's strength (updateWeather); lamps lit after the first frames (a streamed decor) take it at once
  for (const g of [heads, pools]) { nightGlow(g); if (G.weather) { g.material.opacity *= G.weather.night; g.visible = G.weather.night > 0.004 || G.weather.frames < 3; } }
}

let BEAM = null;
/** The headlight beam: bright at the kart, gone at the far end; kept across races. */
const beamTex = () => BEAM || (BEAM = canvasTexture(64, 64, (c, w, h) => { const g = c.createLinearGradient(0, h, 0, 0); g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.5, 'rgba(255,255,255,0.3)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); }));

/**
 * A kart's headlight cone for the night: one additive trapezoid lying on
 * the ground ahead of the kart, in the kart's frame (z forward), for the
 * caller to hang in the scene beside the kart and move with it (race.js
 * makeKart). Not a light (PLAN A.4), and not a part of the kart: the kart's
 * tree, and so its golden hashes, are untouched.
 */
export function headlightCone() {
  const pos = [], uv = [], idx = [];
  quad(pos, uv, idx, [-0.75, 0.12, 1.9], [0.75, 0.12, 1.9], [2.6, 0.12, 11], [-2.6, 0.12, 11]);
  const m = new THREE.Mesh(geometryOf(pos, uv, idx), glowMat(0xfff1b0, 0.5, beamTex()));
  m.name = 'headlights'; m.frustumCulled = false;
  return nightGlow(m);   // its opacity follows the night; its visibility is the kart's, and the caller's
}

// ---------- Rain ----------
/**
 * The rain: cosmetic, no physics. Where GPU particles are drawn (ambient.js) it is streaks wrapped round the camera in
 * the vertex shader, slanted by the wind, at no per-frame cost; headless, the streak cylinder that follows the player.
 */
/** Who makes the GPU rain: ambient.js registers its emitter here, so this module (which the title's stage loads too)
 * does not import the race engine's particles. None registered, or none made (headless): the streak cylinder. */
let rainMaker = null;
export function setRainMaker(make) { rainMaker = make; }

/** Build the rain; returns `{ set(strength, prime) }`: how hard it falls, 0..1 (`prime`: drawn even at 0, for its program's sake). */
function rain(scene) {
  const drops = rainMaker?.() ?? null;
  if (drops) {
    scene.add(drops);
    const base = drops.material.uniforms?.uOpacity?.value ?? 1;
    return { set(k, prime) { if (drops.material.uniforms?.uOpacity) drops.material.uniforms.uOpacity.value = base * k; drops.visible = k > 0.004 || prime; } };
  }
  const t = disposable(canvasTexture(256, 256, (c, w, h) => { c.clearRect(0, 0, w, h); let s = 3; const nx = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; for (let i = 0; i < 90; i++) { const x = nx() * w, y = nx() * h, l = 20 + nx() * 40; c.fillStyle = 'rgba(220,230,240,' + (0.25 + nx() * 0.4).toFixed(2) + ')'; c.fillRect(x, y, 1, l); if (y + l > h) c.fillRect(x, 0, 1, y + l - h); } }));
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(8, 3);
  const g = new THREE.Mesh(new THREE.CylinderGeometry(28, 28, 40, 24, 1, true), disposable(new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.6, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false, fog: false })));
  g.name = 'rain'; g.frustumCulled = false; scene.add(g);
  G.animated.push(dt => { t.offset.y -= dt * 1.6; if (G.player) g.position.set(G.player.pos.x, 12, G.player.pos.z); });
  return { set(k, prime) { g.material.opacity = 0.6 * k; g.visible = k > 0.004 || prime; } };
}
