// The circuits' ambient particles, the weather's and the finish line's
// celebration: which GPU emitters (gpuparticles.js) a race gets, where they
// stand and how many instances each holds per detail level.
//
// - buildAmbient(world, track) is the last step of a circuit's decor
//   (track.js buildTrackPhases): a generator like the builders, so the
//   pre-build and the stream slice it over frames. Each system is one emitter
//   and one draw call, placed from the road's samples and from the spots the
//   decor marked as it was built (decor/anchors.js). The emitters go into the
//   decor's `world` group: the far culling (race.js cullDecor) hides them by
//   their own bounds, and race.js disposeScene frees them with the scene.
// - The counts are AMBIENT (per circuit and system, [détaillés, légers]) and
//   stay inside AMBIENT_BUDGET: at most 8,000 instances in 8 draws on
//   "détaillés", 2,500 in 6 on "légers" (the art review's budget).
// - The climate decides what a race shows: fireflies only once the lamps are
//   lit, petals by day; flashes are stronger at night; everything that is lit
//   rather than glowing takes the climate's light as a tint.
// - Global systems: rainEmitter() is the overcast sky's rain (climate.js
//   swaps its streak cylinder for it where particles are drawn), and every
//   circuit gets confetti cannons and fireworks at the line, one-shots that
//   celebrate() starts by writing one uniform when the player finishes.
// - updateAmbient(dt), once per view frame (race.js viewStep), advances the
//   one clock every emitter reads and watches for the player's finish.
//
// Under prefers-reduced-motion the fluttering clouds (confetti, leaves,
// petals, papers, dust), the flashes and the celebration are not built; the
// slow systems (fountains, steam, mist, birds, fireflies, rain) stay.
//
// Nothing here runs on the game server: it builds its circuits without decor
// (`decor: false`), and without a DOM gpuparticles.js builds no emitter, so
// every function below returns early. The simulation never reads this module.
import { nightVisible, pickClimate, setRainMaker } from './climate.js';
import { CLIMATE_FLAGS } from './weather.js';
import { createEmitter, particleRng, particlesLive, updateParticles } from './gpuparticles.js';
import { G, disposable, getPoly } from './state.js';
import { anchorsOf, crowdZones } from './decor/anchors.js';
import { yAt } from './decor/context.js';

/** Per circuit, at most this many ambient instances and draw calls (emitters), per detail level. */
export const AMBIENT_BUDGET = Object.freeze({ high: Object.freeze({ instances: 8000, draws: 8 }), low: Object.freeze({ instances: 2500, draws: 6 }) });
/** Instances per system, [détaillés, légers]; 0 is not built. Versailles shows petals by day and fireflies once the lamps are lit, never both. */
export const AMBIENT = Object.freeze({
  elysee: { confetti: [1500, 450], crowds: [1000, 250], flashes: [220, 80] },
  bourbon: { papers: [800, 300], mist: [240, 0], flashes: [120, 50] },
  versailles: { fountain: [3000, 800], petals: [800, 200], fireflies: [600, 200] },
  montmartre: { leaves: [1000, 400], pigeons: [200, 80], steam: [250, 60] },
  marseille: { spray: [1200, 300], gulls: [150, 50], dust: [1000, 300] },
});
/** The global systems' instances, [détaillés, légers]: the rain, and the finish line's cannons and fireworks. */
export const GLOBAL = Object.freeze({ rain: [4000, 1200], cannon: [600, 200], fireworks: [1500, 500] });

/** The light the lit particles stand in, per climate (climate.js): a tint on their colours, as the unlit sprites have no other. */
const LIGHT = { dawn: [1, 0.92, 0.88], noon: [1, 1, 1], golden: [1, 0.9, 0.74], dusk: [0.86, 0.7, 0.74], night: [0.42, 0.48, 0.72], overcast: [0.8, 0.83, 0.86] };
const lightOf = id => LIGHT[id] ?? LIGHT.noon;
const tier = () => (getPoly() === 'high' ? 0 : 1);

let calmOverride = null;
/** Force the reduced-motion answer (tests); null reads the browser's. */
export function setAmbientCalm(v) { calmOverride = v; }
/** Whether the player asked for reduced motion (the notion preview.js `calm` keeps for the stage). */
export const ambientCalm = () => calmOverride ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

/** A point `d` metres past the road's edge on side `sg` of sample `s`, on the road's own slope. */
const beside = (s, sg, d) => { const l = sg * ((s.hw ?? G.hw) + d); return { x: s.x + s.sx * l, y: (s.y || 0) + l * (s.bank || 0), z: s.z + s.sz * l }; };
const sampleAt = i => G.samples[((i % G.N) + G.N) % G.N];
/** `spots` with each one repeated by its weight `w` (rounded, at least once): an emitter deals its instances over the list in turn. */
const weighted = spots => spots.flatMap(s => Array(Math.max(1, Math.round(s.w ?? 1))).fill(s));
/** A stable seed for a circuit's system: the same race shows the same particles. */
const seedOf = (track, k) => { let h = (G.seed >>> 0) ^ 0x9e3779b9; for (const ch of track.id + ':' + k) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193); return h >>> 0; };

/** The heads of the grandstand and of the crowd zones the shared furniture builds (track.js furnish, street.js), for the flashes. */
function crowdHeads(rng) {
  const out = [], N = G.N, hw = G.hw;
  const s0 = sampleAt(0), gx = s0.x + s0.sx * (hw + 3), gz = s0.z + s0.sz * (hw + 3), rot = Math.atan2(s0.sx, s0.sz), c = Math.cos(rot), sn = Math.sin(rot);
  for (let t = 0; t < 4; t++) for (let x = -11; x <= 11; x += 1.6) { const lz = 2.2 + t * 2.4; out.push({ x: gx + x * c + lz * sn, y: s0.y + 1.2 + t * 1.3 + 1.35, z: gz - x * sn + lz * c }); }
  for (const [from, to, sg] of crowdZones(N)) for (let i = from; i < to; i += 2) { const s = sampleAt(i), lat = sg * ((s.hw ?? hw) + 2.8 + rng.range(0, 3)); out.push({ x: s.x + s.sx * lat, y: s.y + lat * (s.bank || 0) + 1.6, z: s.z + s.sz * lat }); }
  return out;
}
/** The spots within `d` metres of the road: what stands further off is never seen from a kart. */
function nearRoad(spots, d) {
  return spots.filter(a => { for (let i = 0; i < G.N; i += 4) { const s = G.samples[i]; if ((s.x - a.x) ** 2 + (s.z - a.z) ** 2 < d * d) return true; } return false; });
}
/** `n` of `list`, drawn without order. */
function some(list, n, rng) { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); }

/**
 * The systems of circuit `id` for a climate, as createEmitter options ({ name, kind, count, spots, ... }): what
 * buildAmbient builds, readable without building (tests, the budget). Call it once the circuit's decor is built.
 */
export function ambientPlan(track, climateId = pickClimate(track), { calm = ambientCalm(), plan: weather = null } = {}) {
  const id = track.id, counts = AMBIENT[id] ?? {}, t = tier(), N = G.N, night = climateId === 'night' || climateId === 'dusk', light = lightOf(climateId);
  const n = k => counts[k]?.[t] ?? 0, plan = [];
  const add = (name, kind, count, o = {}) => { if (count > 0) plan.push({ name, kind, count, seed: seedOf(track, name), ...o }); };
  const rng = particleRng(seedOf(track, 'plan'));
  if (!N) return plan;

  if (id === 'elysee' || id === 'bourbon') {
    // the press: a flash at every photographer the decor placed, and in the grandstand and the crowds; stronger and more of them after dark
    const k = n('flashes'), press = nearRoad(anchorsOf('flash'), 120), heads = crowdHeads(rng);
    if (!calm) add('flashes', 'flashes', k, { spots: [...some(press, Math.ceil(k * 0.6), rng), ...some(heads, k, rng)].slice(0, k), size: night ? 1.25 : 0.9, opacity: night ? 1 : 0.8 });
  }
  if (id === 'elysee' && !calm) {
    // tricolour confetti over the start and finish straight (the palace stands inside the loop, too far from the road to shower)
    const line = []; for (let i = -30; i <= 36; i += 6) { const s = sampleAt(i); line.push({ x: s.x, y: s.y, z: s.z, r: (s.hw ?? G.hw) + 5, h: 13 }); }
    add('confetti', 'confetti', n('confetti'), { spots: line, tint: light });
    // and over the three crowds round the lap
    const crowds = []; for (const [from, to] of crowdZones(N).slice(1)) for (let i = from - 6; i <= to + 6; i += 6) { const s = sampleAt(i); crowds.push({ x: s.x, y: s.y, z: s.z, r: (s.hw ?? G.hw) + 5, h: 12 }); }
    add('crowds', 'confetti', n('crowds'), { spots: crowds, tint: light });
  }
  if (id === 'bourbon') {
    // tracts in the wind round the player; mist lying on the Seine where the road runs along it
    if (!calm) add('papers', 'papers', n('papers'), { tint: light });
    // the Seine runs a hundred metres from the road: its mist is drawn where it reaches the quay, between the road and the water
    const river = anchorsOf('river'), banks = [];
    const tunnels = anchorsOf('tunnel');
    for (let i = 0; i < N; i += 7) {
      if (tunnels.some(t => i > t.from - 8 && i < t.to + 8)) continue;   // not under the quay
      const s = G.samples[i]; let near = null, bd = 260 * 260;
      for (const a of river) { const dz = Math.max(0, Math.abs(s.z - a.z) - a.hz), d = (s.x - a.x) ** 2 + dz * dz; if (d < bd) { bd = d; near = a; } }
      if (!near) continue;
      const tz = near.z + Math.sign(s.z - near.z) * near.hz, k = rng.range(0.12, 0.7), x = s.x, z = s.z + (tz - s.z) * k;
      banks.push({ x, y: Math.max(yAt(x, z), k > 0.5 ? near.y : -1e9), z, r: 16 });
    }
    add('mist', 'mist', n('mist'), { spots: banks, tint: light, opacity: night ? 0.46 : 0.42 });
  }
  if (id === 'versailles') {
    add('fountain', 'fountain', n('fountain'), { spots: weighted(anchorsOf('fountain')), tint: light });
    // Fireflies after dark, petals by day. A race whose weather (`plan`, weather.js) passes from one to the other has
    // both, each marked with `when`: the weather shows the one that suits the hour (climate.js nightVisible).
    const dark = weather ? weather.needs.night : night, day = weather ? weather.keys.some(k => !(CLIMATE_FLAGS[k.climate]?.night > 0)) : !night, both = dark && day;
    if (dark) add('fireflies', 'fireflies', n('fireflies'), both ? { when: 'night' } : {});
    if (day && !calm) add('petals', 'petals', n('petals'), { tint: light, ...(both ? { when: 'day' } : {}) });   // by day, petals from the parterres drift over the allées
  }
  if (id === 'montmartre') {
    if (!calm) add('leaves', 'leaves', n('leaves'), { tint: light });
    add('pigeons', 'pigeons', n('pigeons'), { spots: anchorsOf('pigeon').map(a => ({ ...a, r: 8, h: 7 })), tint: light });
    add('steam', 'steam', n('steam'), { spots: weighted(nearRoad(anchorsOf('steam'), 70)), tint: light.map(v => 0.45 + 0.55 * v) });   // steam catches the light: half the climate's tint
  }
  if (id === 'marseille') {
    const shore = anchorsOf('shore');
    add('spray', 'spray', n('spray'), { spots: shore, tint: light });
    // gulls: over the harbour where the decor's own wheel, and along the Corniche over the road
    add('gulls', 'gulls', n('gulls'), { spots: [...anchorsOf('wheeling').map(a => ({ ...a, r: a.r * 1.3, h: a.h + 6 })), ...shore.filter(a => a.gulls).map(a => ({ x: a.x, y: a.top, z: a.z, r: 34, h: 15 }))], tint: light });
    if (!calm) add('dust', 'dust', n('dust'), { tint: light });
  }
  return plan;
}

/**
 * The finish line's celebration, as createEmitter options: confetti cannons at the gantry's posts and along the first
 * metres past the line, fireworks over the road ahead, where the camera looks as the player crosses. One-shots.
 */
export function celebrationPlan(track, climateId = pickClimate(track)) {
  const t = tier(), night = climateId === 'night' || climateId === 'dusk', light = lightOf(climateId), mouths = [], sky = [];
  if (!G.N) return [];
  for (const i of [0, 28, 56, 84, 112]) for (const sg of [1, -1]) { const s = sampleAt(i), p = beside(s, sg, 1.2); mouths.push({ x: p.x, y: p.y + 1.2, z: p.z, dx: -s.sx * sg, dz: -s.sz * sg }); }
  for (const [i, lat] of [[45, -10], [95, 12], [150, -6], [210, 9]]) { const s = sampleAt(i); sky.push({ x: s.x + s.sx * lat, y: s.y, z: s.z + s.sz * lat, h: 27, r: 14 }); }
  return [
    { name: 'cannon', kind: 'cannon', count: GLOBAL.cannon[t], spots: mouths, seed: seedOf(track, 'cannon'), tint: night ? light.map(v => Math.min(1, v * 1.7)) : light },
    // against a daylight sky an additive spark is lost: by day the bursts are alpha-blended, saturated sparks
    { name: 'fireworks', kind: 'fireworks', count: GLOBAL.fireworks[t], spots: sky, shells: t ? 5 : 8, seed: seedOf(track, 'fireworks'), blend: night ? 'additive' : 'alpha', ...(night ? {} : { colours: [0x2f55c7, 0xe63946, 0xf2c14e, 0xffffff, 0xff7a1a] }) },
  ];
}

/**
 * Build the circuit's ambient emitters and its celebration into `world` (the decor's group). A generator, yielding
 * between systems. Headless it builds nothing. The emitters are listed in world.userData.ambient:
 * { emitters: [...], celebration: [...] }.
 */
export function* buildAmbient(world, track) {
  if (!particlesLive() || !world) return;
  const climate = pickClimate(track), calm = ambientCalm(), reg = { emitters: [], celebration: [], climate };
  world.userData.ambient = reg;
  const make = (o, list) => {
    const e = createEmitter(o); if (!e) return;
    e.name = 'ambient:' + o.name; disposable(e.material); world.add(e); list.push(e);
    if (o.when) nightVisible(e, o.when === 'night');
  };
  for (const o of ambientPlan(track, climate, { calm, plan: G.layout?.weather ?? null })) { make(o, reg.emitters); yield; }
  if (!calm) for (const o of celebrationPlan(track, climate)) { make(o, reg.celebration); yield; }
}

/** The overcast sky's rain: streaks wrapped round the camera, one draw. Null headless. */
export function rainEmitter() {
  const e = createEmitter({ kind: 'rain', count: GLOBAL.rain[tier()], seed: 7, tint: lightOf('overcast'), renderOrder: 7 });
  if (e) { e.name = 'rain'; disposable(e.material); }
  return e;
}
setRainMaker(rainEmitter);

/** What `scene`'s ambient emitters hold: { instances, draws, systems: { name: count } } for the ambient ones, and the same for the celebration. */
export function ambientStats(scene = G.scene) {
  const reg = (scene?.userData.world ?? scene)?.userData.ambient;
  const sum = list => ({ instances: list.reduce((n, e) => n + e.userData.particles.count, 0), draws: list.length, systems: Object.fromEntries(list.map(e => [e.name.replace('ambient:', ''), e.userData.particles.count])) });
  return reg ? { ...sum(reg.emitters), celebration: sum(reg.celebration) } : null;
}

let clock = 0, fired = false;
/** Start the particles' clock for a new race (race.js startField). */
export function initAmbient() { clock = 0; fired = false; if (particlesLive()) updateParticles(0); }
/** Fire the finish line's cannons and fireworks in `scene` now. Returns how many emitters started. */
export function celebrate(scene = G.scene) {
  const list = scene?.userData.world?.userData.ambient?.celebration ?? [];
  for (const e of list) e.start();
  return list.length;
}
/**
 * One view frame: advance the clock every emitter reads, and start the celebration the moment the followed kart
 * finishes. This is all the per-frame work the GPU particles need. A no-op headless.
 */
export function updateAmbient(dt) {
  if (!particlesLive()) return;
  clock += dt; updateParticles(clock);
  const done = !!G.player?.finished;
  if (done && !fired) celebrate();
  fired = done;
}
