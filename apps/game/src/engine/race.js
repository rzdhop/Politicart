// The race: setting it up, stepping it, and ending it.
//
// This is the orchestration that used to be the top half of frame() plus
// startRace() in game.js. The engine side of a frame is one call, stepRace,
// which runs the countdown, the physics contract (updateKart for every kart,
// then kartCollisions, pickupItems, updateProjectiles, updateRanks -- in that
// order and no other), the animated props, the crossings, the crowd, the
// camera and the wrong-way timer, draws the minimap on the canvas the UI
// handed over (engine/minimap.js), and returns the frame payload. It never
// touches the DOM: text goes out through engine/events.js, the state through
// engine/machine.js, the readouts through the returned payload.
//
// The UI owns the clock. It calls stepRace(dt) only while the race is live
// (countdown or race), drains the events, renders the payload and then asks
// renderRace() to draw the scene. While paused or on the results it still
// calls renderRace() so the scene stays on screen, but not stepRace.
import * as THREE from './three.js';

import { initAmbient, updateAmbient } from './ambient.js';
import { sfx } from './audio.js';
import { weatherAt } from './weather.js';
import { SHADOW_AHEAD, aimSun, applyClimate, headlightCone, updateWeather } from './climate.js';
import { CHARACTERS, TRACKS, difficultyOf } from './data.js';
import { updateCyclists } from './cyclists.js';
import { hintFor, say, setHint } from './events.js';
import { line } from './lines.js';
import { pickupItems, stunKart, updateProjectiles } from './items.js';
import { syncBallotBoxes } from './ballotbox.js';
import { castFromLarge, disposeTree } from './geo.js';
import { pickupCoins, syncCoins } from './coins.js';
import { freshTally, pickGoals } from './goals.js';
import { startEvents, updateEvents } from './raceevents.js';
import { buildKart, raceLod } from './kart.js';
import { myStyle } from './garage.js';
import { disposePilot } from './pilot.js';
import { defaultStyle } from './kartstyle.js';
import { transition } from './machine.js';
import { buildMinimapBase, drawMinimap } from './minimap.js';
import { framePayload } from './payload.js';
import { kartCollisions, launch, recoverStuck, updateDraft, updateKart, updateKartVisual, updateRanks } from './physics.js';
import { applyPrebuilt, prebuiltSeed, startStream, STREAM, takePrebuilt } from './prebuild.js';
import { camera, getRenderer } from './render.js';
import { newSeed } from './seed.js';
import { CFG, G, SHADOWS, STEP, takeSteps } from './state.js';
import { buildTrackPhases, DECOR_WAIT, decorNotLoaded, PLAYABLE } from './track.js';
import { buildTrail } from './trail.js';
import { initVfx, updateVfx } from './vfx.js';
import { clamp, doubles, lerp, rand, wrapAngle } from './util.js';

// ---------- Kart entities ----------
function makeKart(def, isAI, style) {
  style = style ?? defaultStyle(def);
  const mesh = buildKart(def, style);
  // on « détaillés » the bolts, the lamps and the axles are a quarter of a kart's draws in the shadow pass, for marks the map cannot hold
  if (SHADOWS() && raceLod() === 'race-high') castFromLarge(mesh);   // never on the server, whose kart has no geometry
  // The trail lives in world space, so it goes into the scene beside the kart, not under it.
  // G.scene exists by now: startField builds it before the grid, joinField runs mid-race.
  const trail = buildTrail(style.trail);
  if (trail) { mesh.userData.trail = trail; G.scene.add(trail.group); }
  // At night (climate.js) the kart's headlights throw a cone on the road: an unlit quad beside the kart, like the
  // trail, that follows the kart's mesh each sim step. Never a part of the kart (its hashes are pinned, kart.test.js).
  if (G.climate?.lampsOn) {
    const cone = headlightCone(); mesh.userData.headlights = cone; G.scene.add(cone);
    G.animated.push(() => { cone.position.copy(mesh.position); cone.rotation.y = mesh.rotation.y; cone.visible = mesh.visible && (G.weather?.night ?? 1) > 0.004; });   // lit only while it is dark (climate.js updateWeather)
  }
  // Every field a race ever writes is declared here, in one order, and every number is a floating-point field
  // from the start (util.js doubles): a kart that gains a key or changes a field's kind mid-race costs a recompilation.
  const kart = {
    def, style, stats: def.stats, isAI, mesh, pos: doubles({ x: 0, z: 0 }), heading: 0, speed: 0,
    drift: doubles({ active: false, dir: 0, charge: 0 }), boost: 0, boostPower: 1.4, stun: 0, invincible: 0, slowed: 0, slowMul: 0.55, spared: 0, draft: 0, drafted: false, revAt: 0, fly: 0, relance: 0, relanceTimer: 0,
    item: null, itemRolling: 0, pendingItem: null, itemTimer: 0, powerCd: 8 + rand(0, 6), powerUses: 0,
    y: 0, vy: 0, air: false, trick: false, rampPrev: null, slip: 0, confused: 0, pitGrace: 0, padGrace: 0, steer: 0, phantom: 0,
    kx: 0, kz: 0, bump: 0, bumpCd: 0, bumpPower: 1, bumpSide: 1, shield: 0, rabot: 0, capped: 0,
    idx: 0, lap: 0, progress: 0, rank: 0, finished: false, finishTime: 0,
    itemUses: 0, hitGrace: 0, coins: 0, pickups: 0, tally: freshTally(), goalsDone: 0, section: 0, sectionAt: 0,
    team: null, god: false, lane: isAI ? rand(-6, 6) : 0, laneTimer: rand(2, 6), aiSpeedMul: 1, skill: rand(-0.03, 0.03), hazardGrace: 0, lapStart: 0, bestLap: Infinity, maxLap: 0,
    offroad: false, driving: false, solidCd: 0, wallT: 0, rampSlope: 0, stuckT: 0, stuckAt: NaN, windup: 0, windupKind: null, tp: 0, away: false,
  };
  return doubles(kart);
}

/**
 * Build the scene for the chosen circuit, place the field and start the
 * countdown. Ends with the transition into 'countdown', which is what tells
 * the UI to show the HUD and redraw the minimap base. Solo play draws the
 * race's seed here (DEC-049), or takes the one the pre-build drew for this
 * circuit (prebuild.js, DEC-055); tests pass one.
 */
export function startRace({ seed = prebuiltSeed(G.trackIdx) ?? newSeed(), difficulty = G.pickedDifficulty } = {}) {
  const others = CHARACTERS.filter((c, i) => i !== G.charIdx).sort(() => Math.random() - 0.5).slice(0, CFG.numAI);
  const slots = others.map(def => ({ def, isAI: true }));
  // The grid's last slot is its front row (startField): the player used to start there, with nobody to pass.
  // The level says where they start now (data.js DIFFICULTY.grid, 1 the front row).
  slots.splice(Math.max(0, slots.length + 1 - difficultyOf(difficulty).grid), 0, { def: CHARACTERS[G.charIdx], isAI: false, local: true, style: myStyle(CHARACTERS[G.charIdx]) });
  startField(slots, { seed, difficulty });
}

/**
 * Start a race on circuit G.trackIdx with a given grid, in grid order. Each
 * slot is `{ def, isAI, team?, local?, style?, god? }`, `style` being a full kart
 * style (the character's default when absent), `god` the admin's creative-mode
 * kart (DEC-030: neutral, untouchable, no cooldown); the `local` slot becomes G.player,
 * the kart this screen follows. Solo play passes five AI and the player
 * last; the game server and its clients pass the lobby's roster (DEC-014).
 * `seed` is the race's (DEC-049): it picks the layout and every draw that
 * shapes the race, so every side passes the same one; 0 by default. It is
 * also part of the key a circuit built ahead must match (prebuild.js,
 * DEC-055): solo play takes the pre-build's own seed (startRace).
 * `decor: false` builds the circuit without what is only ever seen (the game
 * server). `difficulty` is the solo level (data.js DIFFICULTY); a team race
 * leaves it at 'normal'. In the browser (STREAM.on) the race starts once the circuit is
 * playable and the rest of the decor is built in its frames.
 */
export function startField(slots, { seed = 0, decor = true, difficulty = 'normal' } = {}) {
  G.difficulty = difficultyOf(difficulty).id;
  if (G.scene) {
    // the karts of the race before: their trails' materials and their pilots' own (the geometries go with the scene)
    for (const k of G.karts) { k.mesh.userData.trail?.dispose(); const d = k.mesh.userData.driver; if (d && d.userData.lod) disposePilot(d); }
    disposeScene(G.scene);
  }
  const track = TRACKS[G.trackIdx]; G.track = track;
  // DEC-055: the circuit built ahead while the player chose (prebuild.js), when it is this one at this detail and seed; else built below as before.
  const pre = takePrebuilt({ trackIdx: G.trackIdx, seed });
  const scene = pre ? pre.scene : new THREE.Scene();
  G.scene = scene; G.animated = []; G.hazards = []; G.projectiles = []; G.crowd = []; G.lamps = []; G.disposables = []; G.wetMats = []; G.nightMats = []; G.hazeMats = []; G.nightVis = []; G.weather = null; G.wet = 0;
  G.entitySeq = 0;   // before the track: its static obstacles take the first ids, the same on every side
  let rest = pre ? pre.gen : null;   // what a streamed race still has to build
  if (pre) applyPrebuilt(pre);
  else {
    const gen = buildTrackPhases(scene, track, { seed, decor });
    for (let r = gen.next(); !r.done; r = gen.next()) {
      if (STREAM.on && decor && r.value === PLAYABLE) { rest = gen; break; }
      if (r.value === DECOR_WAIT) throw decorNotLoaded(track);   // a whole circuit at once cannot wait for its decor's chunk (decor/all.js)
    }
  }
  if (rest) startStream(scene, rest);
  // the lights, the sky and the air, after the track so the climate finds the lamps the decor registered (DEC-051)
  applyClimate(scene, track, G.layout?.climate ?? track.climates?.[0] ?? 'noon');
  buildMinimapBase();
  initVfx(scene);   // the effects' pools for this race, at this detail level (a no-op headless)
  initAmbient();    // the GPU particles' clock (ambient.js; a no-op headless)

  G.karts = slots.map(sl => { const k = makeKart(sl.def, sl.isAI, sl.style); k.team = sl.team ?? null; k.god = sl.god === true; return k; });
  const local = slots.findIndex(sl => sl.local);
  G.player = G.karts[local] ?? G.karts.find(k => !k.isAI) ?? G.karts[G.karts.length - 1];
  G.karts.forEach((k, i) => {
    const s = G.samples[6 + i * 4]; const lane = (i % 2 === 0 ? 1 : -1) * 4.5;
    k.pos.x = s.x + s.sx * lane; k.pos.z = s.z + s.sz * lane; k.heading = Math.atan2(s.tx, s.tz); k.idx = 6 + i * 4; k.y = s.y;
    k.mesh.position.set(k.pos.x, k.y, k.pos.z); k.mesh.rotation.y = k.heading; scene.add(k.mesh);
  });
  resetClock();
  G.time = 0; G.countdown = 3.6; G.resultsAt = Infinity; G.wrongTimer = 0; G.laps = CFG.laps;
  G.goals = pickGoals(G.seed); startEvents(G.seed);   // the run's three goals and its three live events, from the race seed (DEC-064, DEC-066)
  const s = G.samples[0]; camera.position.set(s.x - s.tx * 14, s.y + 7, s.z - s.tz * 14); camera.fov = 65; CAM.yaw = Math.atan2(s.tx, s.tz);
  setHint('Ramassez une urne pour obtenir un objet.');
  // The god's hint only: a banner here would reach the god twice in a team race, once from this client and once from the server's copy of the engine.
  if (G.player.god) hintFor(G.player, 'Mode dieu : pouvoir sans recharge, objets à volonté, intouchable. Vous ne marquez pas de points.');
  transition('countdown');
}

/**
 * Add a kart to the race in progress (DEC-031: the admin joins any game at
 * any moment). `sl` is a slot as startField takes them. The kart starts a
 * little behind the last kart still racing, on its lap, and takes the next
 * grid slot: its index in G.karts is G.karts.length before the call.
 */
export function joinField(sl) {
  const k = makeKart(sl.def, sl.isAI, sl.style); k.team = sl.team ?? null; k.god = sl.god === true;
  const racing = G.karts.filter(o => !o.finished);
  const last = racing.length ? racing.reduce((m, o) => (o.progress < m.progress ? o : m)) : null;
  let idx = last ? last.idx - 8 : 6, lap = last ? last.lap : 0;
  if (idx < 0) { idx += G.N; lap--; }
  const s = G.samples[idx];
  k.pos.x = s.x; k.pos.z = s.z; k.heading = Math.atan2(s.tx, s.tz); k.idx = idx; k.lap = lap; k.maxLap = Math.max(0, lap); k.progress = lap + idx / G.N;
  k.lapStart = G.time; k.rank = G.karts.length; k.powerCd = k.god ? 0 : k.powerCd; k.y = s.y;
  k.mesh.position.set(k.pos.x, k.y, k.pos.z); k.mesh.rotation.y = k.heading; G.scene.add(k.mesh);
  G.karts.push(k);
  return k;
}

/** Free what the renderer holds for a scene (or any object tree) that is being replaced (geo.js disposeTree), and what the race registered as disposable (textures, materials). */
export function disposeScene(scene) {
  // the geometries, the instanced meshes' own buffers, and the lights' shadow maps (the sun's is a render target of its own)
  disposeTree(scene);
  for (const d of G.disposables) if (d && typeof d.dispose === 'function') d.dispose();
  G.disposables = [];
}

// ---------- Camera & sun ----------
/**
 * The chase camera's own yaw, apart from the kart's heading. A stunned kart
 * spins at 11 rad/s (physics.js); a camera placed straight off its heading
 * swung round the kart with it, its position lerped across the circle (so it
 * cut through the kart) while its aim whipped round: the kart turned and the
 * view lurched. The camera now follows CAM.yaw, eased the short way round
 * towards the heading, and held while the kart spins, so a hit spins the kart
 * on screen and never the view; when the spin ends (the kart faces the road
 * again) the view swings back in a fraction of a second.
 */
export const CAM = { yaw: 0 };
/** How fast CAM.yaw catches the heading while driving (1/s): quick enough to read as locked behind the kart, smooth through a snap (a wall, a teleport, the end of a spin). */
export const CAM_YAW_RATE = 12;

/** Ease CAM.yaw towards kart k's heading over dt, the short way round; held still while k is stunned. */
export function followYaw(k, dt) {
  if (k.stun > 0) return CAM.yaw;
  CAM.yaw = wrapAngle(CAM.yaw + wrapAngle(k.heading - CAM.yaw) * (1 - Math.exp(-dt * CAM_YAW_RATE)));
  return CAM.yaw;
}

/** The sun's offset from the point it lights when no climate set one (the legacy sun). */
const SUN_OFFSET = Object.freeze({ x: 120, y: 200, z: 80 });

function updateCamera(dt) {
  const k = G.player; const yaw = followYaw(k, dt); const fx = Math.sin(yaw), fz = Math.cos(yaw);
  // A screen held upright sees a narrow slice of the road: widen the lens and
  // pull back and up as the aspect drops below 1, so a phone in portrait
  // still shows the road ahead and the karts beside it.
  const narrow = clamp(1 - camera.aspect, 0, 0.6);
  // Closer and lower than it used to be (A-033), so the kart's parts and its
  // trail read on screen; the portrait terms are unchanged.
  const back = (k.speed < -2 ? -11 : 10.5 - Math.min(2, k.boost * 2)) + narrow * 9;
  const ty = k.y + 5.6 + (k.fly > 0 ? 3 : 0) + narrow * 5;                          // k.y is the kart's absolute height (DEC-050)
  const tx = k.pos.x - fx * back, tz = k.pos.z - fz * back;
  const a = 1 - Math.exp(-dt * (G.state === 'countdown' ? 1.6 : 6));
  camera.position.x = lerp(camera.position.x, tx, a); camera.position.z = lerp(camera.position.z, tz, a); camera.position.y = lerp(camera.position.y, ty, a);
  camera.lookAt(k.pos.x + fx * 5, k.y + 1.0 + (k.mesh.position.y - k.y) * 0.5, k.pos.z + fz * 5);
  // a short camera shake when the followed kart is bumped
  if (k.bump > 0) { const e = k.bump * (k.bumpPower || 1) * 0.5; camera.position.x += Math.sin(G.time * 71) * e; camera.position.y += Math.sin(G.time * 53) * e * 0.6; }
  // the effects' share (vfx.js): a hit's shake, a landing's dip, a boost's kick of the lens
  const hud = G.fxHud;
  if (hud) { const e = hud.shake * 0.35; camera.position.x += Math.sin(G.time * 67 + 1) * e; camera.position.y += Math.sin(G.time * 47) * e * 0.6 - hud.dip * 0.8; }
  camera.fov = lerp(camera.fov, (k.boost > 0 ? 76 : 65) + narrow * 30 + (hud ? hud.kick * 6 : 0), 1 - Math.exp(-dt * 5)); camera.updateProjectionMatrix();
  // the sun's shadow box, over what the camera looks at: ahead of it along its view, at the kart's height, on the map's texel grid (climate.js)
  if (G.sun) {
    camera.getWorldDirection(AHEAD); const h = Math.hypot(AHEAD.x, AHEAD.z) || 1;
    aimSun(G.sun, G.sunOffset || SUN_OFFSET, camera.position.x + AHEAD.x / h * SHADOW_AHEAD, k.y, camera.position.z + AHEAD.z / h * SHADOW_AHEAD);
  }
}

// ---------- Wrong way ----------
// The banner appears after 1.2 s the wrong way, counted in real time.
function updateWrongWay(dt) {
  const k = G.player; const s = G.samples[k.idx]; const dot = Math.sin(k.heading) * s.tx + Math.cos(k.heading) * s.tz;
  G.wrongTimer = (dot < -0.2 && k.speed > 3 && !k.finished) ? G.wrongTimer + dt : 0;
}

// ---------- The solo race's clock ----------
// A solo race used to step once per displayed frame, by the frame's own
// length: the same drive finished up to 7 % apart between a 20 Hz and a
// 240 Hz screen. It now steps like the server and the predicted kart of a
// team race (DEC-052): whole steps of STEP, as many as the frame is due
// (state.js takeSteps, the clock netrace.js runs on too), and the karts are
// drawn between the last two steps, so a screen faster or slower than 60 Hz
// shows a smooth race that is the same race.
let clockAcc = 0;
/** Start the clock afresh: a new race (startField). */
export function resetClock() { clockAcc = 0; }
/** A kart that moved farther than this in one step was teleported, and is not drawn half-way there (m). */
const POSE_JUMP = 8;

/**
 * Run the fixed steps a displayed frame of `dt` seconds is due, and return
 * how far the frame stands between the last two, 0 to 1. Each kart keeps the
 * pose it had before the last step in `k.was`. The steps leave the meshes
 * alone (G.framePose): stepRace poses them. Stops at the step that ends the race.
 */
export function advanceRace(dt) {
  const due = takeSteps(clockAcc, dt); clockAcc = due.acc;
  G.framePose = true;
  try {
    for (let n = 0; n < due.steps && !raceOver(); n++) {
      for (const k of G.karts) { const w = k.was ?? (k.was = {}); w.x = k.pos.x; w.z = k.pos.z; w.y = k.y; w.h = k.heading; }
      simStep(STEP);
    }
  } finally { G.framePose = false; }
  return clamp(clockAcc / STEP, 0, 1);
}

/**
 * One engine frame of a live race. Returns the frame payload. May end the
 * race, in which case the transition to 'results' happens before it returns
 * and the UI's listener has already rendered the results.
 */
export function stepRace(dt) {
  const f = advanceRace(dt);
  // Draw every kart between its last two steps: the mesh, the camera, the effects and the minimap read the
  // interpolated pose, and the kart is put back where the simulation left it, to the bit, for the next step.
  const held = G.karts.map(k => {
    const at = { x: k.pos.x, z: k.pos.z, y: k.y, h: k.heading }, w = k.was;
    if (w && (at.x - w.x) ** 2 + (at.z - w.z) ** 2 < POSE_JUMP * POSE_JUMP) {
      k.pos.x = w.x + (at.x - w.x) * f; k.pos.z = w.z + (at.z - w.z) * f; k.y = w.y + (at.y - w.y) * f; k.heading = w.h + wrapAngle(at.h - w.h) * f;
    }
    updateKartVisual(k, dt, clamp(Math.abs(k.speed) / (42 * k.stats.speed), 0, 1));
    const cone = k.mesh.userData.headlights; if (cone) { cone.position.copy(k.mesh.position); cone.rotation.y = k.mesh.rotation.y; cone.visible = k.mesh.visible; }
    return at;
  });
  const payload = viewStep(dt);
  G.karts.forEach((k, i) => { const at = held[i]; k.pos.x = at.x; k.pos.z = at.z; k.y = at.y; k.heading = at.h; });
  if (raceOver()) endRace();
  return payload;
}

/**
 * The view half of a frame, for the local kart G.player: the chase camera,
 * the wrong-way timer, the HUD payload and the minimap. Shared by solo play
 * and the networked race, whose karts come from snapshots (netrace.js).
 */
export function viewStep(dt) {
  updateWeather(G.time);   // the sky of this instant of the race (weather.js): the same for every player, from the seed and the clock
  updateVfx(dt);   // before the camera, which reads the shake and the dip it leaves in G.fxHud
  updateAmbient(dt);   // the GPU particles: one clock uniform, and the celebration when the followed kart finishes
  updateCamera(dt);
  frameFrustum();
  syncBallotBoxes(dt, inFrame); syncCoins(dt, inFrame);
  updateWrongWay(dt);
  const payload = framePayload(G, CFG);
  drawMinimap(payload.kartPositions);
  return payload;
}

const FRUSTUM = new THREE.Frustum(), VIEW = new THREE.Matrix4(), BALL = new THREE.Sphere();
/** Take the race camera's frustum as updateCamera just left it: the one the frame about to be drawn is seen through. */
function frameFrustum() {
  camera.updateMatrixWorld();
  FRUSTUM.setFromProjectionMatrix(VIEW.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
}
/** Whether a ball of radius r at (x, y, z) can show in that frame: what the urnes and the coins ask before posing a copy (ballotbox.js, coins.js). */
function inFrame(x, y, z, r) {
  BALL.center.set(x, y, z); BALL.radius = r;
  return FRUSTUM.intersectsSphere(BALL);
}

/** Put a crossing's vehicle where its clock `c.t` says it is. */
export function placeCrossing(c) {
  const p = (c.t * c.speed) % (4 * c.range); const lat = p < 2 * c.range ? p - c.range : 3 * c.range - p; const dir = p < 2 * c.range ? 1 : -1;
  c.mesh.position.set(c.s.x + c.s.sx * lat, c.s.y + lat * c.s.bank, c.s.z + c.s.sz * lat); c.mesh.rotation.y = Math.atan2(c.s.sx * dir, c.s.sz * dir);
}

/** Bob the crowd to the race clock. */
export function animateCrowd() {
  const ct = G.time * 5; for (const c of G.crowd) if (c.amp) c.g.position.y = Math.abs(Math.sin(ct + c.ph)) * c.amp + (c.base || 0);
}

/**
 * The simulation half of a frame: the countdown, the physics contract, the
 * animated props, the crossings, the cyclists and the crowd. No camera, no payload, no
 * minimap. This is what the game server steps headless (DEC-014); stepRace
 * wraps it with the view half for the browser.
 */
export function simStep(dt) {
  if (G.state === 'countdown') {
    const before = Math.ceil(G.countdown); G.countdown -= dt; const after = Math.ceil(G.countdown);
    if (G.countdown <= 0) { transition('race'); sfx('go'); G.karts.forEach(k => { k.lapStart = 0; launch(k); }); }
    else if (before !== after) sfx('count');
  } else G.time += dt;
  // the road's wetness at this instant, from the race's weather: the same number on the server and on every client
  G.wet = G.layout?.weather?.needs.rain ? weatherAt(G.layout.weather, G.time).wet : 0;

  for (const k of G.karts) updateKart(k, dt);
  kartCollisions(); updateDraft(dt); pickupItems(dt); pickupCoins(dt); updateProjectiles(dt); updateRanks(); recoverStuck(dt); updateEvents(dt);
  for (const f of [...G.animated]) f(dt);
  for (const c of G.crossings) { c.t += dt; placeCrossing(c);
    for (const k of G.karts) { if (k.hazardGrace > 0 || k.fly > 0 || k.y - c.s.y > 1.2) continue; const d = (k.pos.x - c.mesh.position.x) ** 2 + (k.pos.z - c.mesh.position.z) ** 2; if (d < 10) { k.hazardGrace = 1.5; k.speed *= 0.3; if (stunKart(k, 1.3)) say(k, line('hazard.cortege.hit')); } } }
  updateCyclists(dt);
  animateCrowd();
}

// ---------- Far decor ----------
const BOX = new THREE.Box3(), CENTRE = new THREE.Vector3(), SIZE = new THREE.Vector3(), AHEAD = new THREE.Vector3();
/** How far past the fog's end a piece must be before it is dropped, metres: room for a frame's travel. */
const FOG_MARGIN = 40;
/**
 * How far over the camera's eye line a dropped piece may rise, as a slope: 0.03 is 1.7 degrees, twenty pixels of a
 * 720-pixel screen. Measured at four points of each circuit (détaillés): at 0 the culling drops 1 to 18 % of the decor's
 * triangles in view, at 0.03 from 11 to 55 %, and past it nothing more. The cost is a low fog-coloured strip of the
 * skyline that appears as the kart nears; the landmarks, which stand well over it, are never dropped.
 */
const SKYLINE = 0.03;
/** A decor piece's reach, measured once: its centre as an offset from its own origin (so a piece that moves is followed), its radius, its top. */
function reachOf(o) {
  const e = o.matrixWorld.elements;
  if (o.isInstancedMesh) { const s = o.boundingSphere; return { x: s.center.x - e[12], y: s.center.y - e[13], z: s.center.z - e[14], r: s.radius, top: o.userData.top - e[13], hidden: false }; }
  BOX.setFromObject(o, true); BOX.getCenter(CENTRE); BOX.getSize(SIZE);
  return { x: CENTRE.x - e[12], y: CENTRE.y - e[13], z: CENTRE.z - e[14], r: SIZE.length() / 2, top: BOX.max.y - e[13], hidden: false };
}
/**
 * Stop drawing the decor the fog has swallowed. Past the fog's end a piece
 * is the fog's colour, and so is the ground behind it, so one that lies
 * wholly beyond it and does not rise over the eye line (SKYLINE) reads as
 * ground: it is hidden until the kart comes back in range. A piece that
 * stands over it stays, as a silhouette against the sky. Depth is taken
 * along the camera's axis, as the fog takes it. The pieces are the build's
 * own chunks (scene.userData.decor, track.js): instanced cells, the fold's
 * cells, merged landmarks. Only what this function hid is shown again, so a
 * piece a builder left hidden stays so. The road's ribbons go the same way,
 * chunk by chunk (cullRibbons). Called by game.js once a frame, in
 * the browser only (the headless tests count what a build shows). Returns
 * how many decor pieces are hidden.
 */
export function cullDecor(scene = G.scene) {
  const list = scene?.userData.decor, fog = scene?.fog;
  if (!list || !fog) return 0;
  camera.getWorldDirection(AHEAD);
  const c = camera.position, limit = fog.far + FOG_MARGIN;
  cullRibbons(scene, limit);
  let hidden = 0;
  for (const o of list) {
    if (!o.parent) continue;   // folded away
    const e = o.matrixWorld.elements, b = o.userData.reach || (o.userData.reach = reachOf(o));
    const depth = (e[12] + b.x - c.x) * AHEAD.x + (e[13] + b.y - c.y) * AHEAD.y + (e[14] + b.z - c.z) * AHEAD.z;
    const gone = depth - b.r > limit && e[13] + b.top - c.y <= SKYLINE * depth;
    if (gone ? o.visible : b.hidden) { o.visible = !gone; b.hidden = gone; }
    if (b.hidden) hidden++;
  }
  return hidden;
}
/**
 * The far culling of the road's ribbons (scene.userData.ribbons, track.js
 * ribbonChunks), with no allowance: a chunk wholly past `limit` along the
 * camera's axis is hidden only when every line of sight through it comes
 * down on the ground plain, which is the same fog there. The plain is a
 * height field no lower than scene.userData.ground.y, so a ray that falls
 * to that height inside the plain's square has met it: the rays through the
 * chunk's bounding sphere, taken at its top, reach that height `fall` times
 * further out than the chunk stands. A chunk on a crest, with sky behind
 * it, stays. Returns how many chunks are hidden.
 */
function cullRibbons(scene, limit) {
  const list = scene.userData.ribbons, ground = scene.userData.ground;
  if (!list || !ground) return 0;
  const c = camera.position, drop = c.y - ground.y;
  let hidden = 0;
  for (const o of list) {
    const b = o.userData.reach || (o.userData.reach = reachOf(o));   // the chunks stand at the origin: their reach is in world space
    const depth = (b.x - c.x) * AHEAD.x + (b.y - c.y) * AHEAD.y + (b.z - c.z) * AHEAD.z, over = c.y - b.top, fall = drop / over;
    const gone = depth - b.r > limit && over > 0
      && Math.abs(c.x + (b.x - c.x) * fall) + b.r * fall <= ground.half && Math.abs(c.z + (b.z - c.z) * fall) + b.r * fall <= ground.half;
    if (gone ? o.visible : b.hidden) { o.visible = !gone; b.hidden = gone; }
    if (b.hidden) hidden++;
  }
  return hidden;
}

/** Draw the race scene with the race camera. Safe to call while paused. */
export function renderRace() {
  if (G.scene) getRenderer().render(G.scene, camera);
}

/** Whether the race is over: the results timer ran out, or every kart has finished. */
export function raceOver() { return G.time >= G.resultsAt || G.karts.every(k => k.finished); }

/** End the race now: the results screen follows from the transition. */
export function endRace() {
  transition('results');
}
