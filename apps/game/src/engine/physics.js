// Kart physics, lap progress and ranking.
//
// updateKart is the per-kart step: input (the player's through the input
// seam, the AI's through aiInput), drift and mini-turbo, ramps and tricks,
// pits, dash pads, hazards and the item roll timer. updateProgress tracks the
// spline index and laps, updateRanks sorts the field, kartCollisions resolves
// kart-on-kart contact.
//
// This code used to write to the HUD from inside the physics step. It now
// emits through engine/events.js instead -- the say() and hintFor() it
// calls are the queue's emitters, not DOM writers -- and the UI drains that
// queue once per frame after the step. Sound stays a direct call: audio is
// already engine-side and a one-frame delay on a bump would be audible. Every
// sound here is a kart's own, so it goes through sfxFor and reaches only
// that kart's driver (DEC-029): a mini-turbo across the circuit is silent.
//
// A god kart (DEC-030, the admin's creative mode) shrugs every debuff off at
// the top of its step and never runs out of items.
//
// **The step order inside frame() -- updateKart for every kart, then
// kartCollisions, pickupItems, updateProjectiles, updateRanks, recoverStuck -- is a
// contract.** Each function assumes what the previous one left in G.
import { sfxFor } from './audio.js';
import { aiInput } from './ai.js';
import { ITEMS, rollItem, difficultyOf } from './data.js';
import { hintFor, say } from './events.js';
import { readInput } from './input.js';
import { landItem, stunKart } from './items.js';
import { COIN_SPEED } from './coins.js';
import { checkGoals, tally } from './goals.js';
import { updateSection } from './sections.js';
import { G, hazardRoad, DRIFT } from './state.js';
import { isFoe } from './teams.js';
import { clamp, fmtTime, lerp, ordinal, rand, wrapAngle, slow } from './util.js';
import { spawnVfx } from './vfx.js';
import { WET_SLIDE, WET_TURN } from './weather.js';

// ---------- Progress & ranking ----------
export function updateProgress(k) {
  const N = G.N; let best = k.idx, bestD = Infinity;
  for (let o = -16; o <= 16; o++) { const i = (k.idx + o + N) % N; const s = G.samples[i]; const d = (k.pos.x - s.x) ** 2 + (k.pos.z - s.z) ** 2; if (d < bestD) { bestD = d; best = i; } }
  const prev = k.idx; k.idx = best;
  if (G.replaying) { k.progress = k.lap + best / N; return; }   // a networked client's replay (DEC-052): laps and the finish are the server's
  if (prev > N * 0.8 && best < N * 0.2) {
    k.lap++;
    if (k.lap > k.maxLap) {
      k.maxLap = k.lap;
      const lapTime = G.time - k.lapStart; k.lapStart = G.time; if (lapTime < k.bestLap) k.bestLap = lapTime;
      if (k.lap >= G.laps && !k.finished) { k.finished = true; k.finishTime = G.time; if (!k.isAI) { onHumanFinish(k); checkGoals(k); } }
      else if (!k.isAI) { say(k, k.lap === G.laps - 1 ? 'DERNIER TOUR !' : 'TOUR ' + (k.lap + 1) + ' — ' + fmtTime(lapTime)); k.section = 0; k.sectionAt = G.time; sfxFor(k, 'lap'); }
    }
  } else if (prev < N * 0.2 && best > N * 0.8) k.lap--;
  k.progress = k.lap + best / N;
}
/** How much faster an AI kart drives per metre it trails the leading human (and slower per metre it leads): 10 % at 1 km. */
export const BAND_PER_M = 1e-4;
export function updateRanks() {
  const sorted = [...G.karts].sort((a, b) => (a.finished && b.finished) ? a.finishTime - b.finishTime : (a.finished ? -1 : b.finished ? 1 : b.progress - a.progress));
  sorted.forEach((k, i) => { k.rank = i; });
  // Rubber-banding is measured against the leading human: the only one in solo play.
  const lead = G.karts.reduce((m, o) => (o.isAI ? m : Math.max(m, o.progress)), -Infinity);
  // A kart the AI drives for a driver who went quiet (`away`) gets no help: it used to finish ahead of players who drove.
  // The gap is in metres of road (it was in laps: the same gap pulled harder on a short circuit), and the level
  // sets how far the band stretches and how fast the AI is to begin with (data.js DIFFICULTY).
  const D = difficultyOf(G.difficulty), length = G.trackLength || 0;
  for (const k of G.karts) if (k.isAI) { const gap = lead === -Infinity ? 0 : (lead - k.progress) * length; k.aiSpeedMul = clamp(1 + gap * BAND_PER_M, D.band[0], k.away ? 1 : D.band[1]) + k.skill + (k.away ? 0 : D.ai); }
}

// ---------- A human finishes ----------
// The arrival toast goes to that driver. The results come 5 s after the last
// human has finished -- in solo play, the moment the player does -- and at
// most FINISH_WAIT seconds after the first one: the others are told how long
// they have, and whoever is still out there then is ranked where they are.
// Without that limit one player who never finished held the room, and a race
// thread of the server, until the race's twelve-minute cap.
export const FINISH_WAIT = 40;
export { DRIFT };
function onHumanFinish(k) {
  const all = G.karts.every(o => o.isAI || o.finished || o.god);
  const first = G.resultsAt === Infinity;
  G.resultsAt = Math.min(G.resultsAt, G.time + (all ? 5 : FINISH_WAIT));
  say(k, 'ARRIVÉE ! ' + ordinal(k.rank + 1)); sfxFor(k, 'finish');
  if (first && !all) for (const o of G.karts) if (!o.isAI && !o.god && !o.finished) say(o, k.def.name.toUpperCase() + ' A FINI — ' + FINISH_WAIT + ' S POUR ARRIVER');
}

// ---------- Kart physics ----------
export function updateKart(k, dt) {
  if (k.god) shrugOff(k);
  const S = k.stats; const baseMax = 42 * S.speed; let maxSpeed = baseMax;
  if (k.boost > 0) maxSpeed *= k.boostPower;
  if (k.invincible > 0) maxSpeed *= 1.2;
  if (k.fly > 0) maxSpeed *= 1.5;
  if (k.slowed > 0) maxSpeed *= k.slowMul;
  if (k.draft > 0) maxSpeed *= 1 + DRAFT.gain * k.draft;                              // in another kart's wake (updateDraft)
  if (k.rabot > 0) maxSpeed *= 0.85;                                                   // coup de rabot: -15 %
  if (k.isAI || k.finished) maxSpeed *= k.aiSpeedMul;
  maxSpeed *= 1 + COIN_SPEED * (k.coins || 0);                                     // every politicoin carried: +0.8 % top speed (coins.js)
  if (!k.isAI && !k.finished) maxSpeed *= catchUp(k.rank, G.karts.length);         // a human at the back gets a little help (DEC-063)
  if (k.capped > 0) maxSpeed = Math.min(maxSpeed, DIRECTIVE_CAP);                     // directive européenne: 110 km/h, rubber-banding included
  updateProgress(k); updateSection(k);
  const s = G.samples[k.idx]; const hw = s.hw ?? G.hw;   // the road's half-width where the kart is (DEC-050)
  let lateral = (k.pos.x - s.x) * s.sx + (k.pos.z - s.z) * s.sz;
  // Rubbing along a wall caps the top speed a little (WALL_CAP); the pavement behind it is furnished, so there is no verge to run wide on.
  k.offroad = k.wallT > 0;
  if (k.offroad && k.invincible <= 0 && k.boost <= 0 && k.fly <= 0 && !k.air) maxSpeed *= WALL_CAP;

  let inp;
  if (k.stun > 0) inp = { throttle: 0, brake: 0, steer: 0, drift: false };
  else if (k.isAI || k.finished) inp = aiInput(k, dt, lateral);
  else { const i = k.ctrl ? k.ctrl() : readInput(); inp = { throttle: i.throttle ? 1 : 0, brake: i.brake ? 1 : 0, steer: (i.right ? 1 : 0) - (i.left ? 1 : 0), drift: i.drift }; }
  k.driving = inp.throttle > 0 || inp.brake > 0;                                     // is the driver asking the kart to move? (recoverStuck)
  if (G.state === 'countdown') {
    // the rocket start (launch): when the throttle went down, as seconds left on the countdown; letting go forgets it
    if (!k.isAI) k.revAt = inp.throttle > 0 ? (k.revAt > 0 ? k.revAt : Math.max(G.countdown, 1e-3)) : 0;
    inp.throttle = 0; inp.brake = 0; inp.drift = false;
  }
  if (k.fly > 0) inp.throttle = 1;
  if (k.confused > 0 && !k.isAI) inp.steer = -inp.steer;                           // éléments de langage: inverted controls
  // the ground: the road's height and camber under the kart (DEC-050), or the plank of a ramp; leaving a ramp's end launches the kart,
  // and so does a crest the road drops away from sharply (a bump, a terrace edge) taken at speed
  let groundY = s.y + lateral * s.bank, onRamp = null;
  for (const r of G.ramps) { const rel = (k.idx - r.i0 + G.N) % G.N; if (rel < r.len && Math.abs(lateral) < hw) { onRamp = r; groundY = r.y0 + r.h * clamp((rel + 0.5) / r.len, 0, 1); } }
  if (k.rampPrev && !onRamp && !k.air) { const r = k.rampPrev; const rel = (k.idx - r.i0 + G.N) % G.N; if (rel >= r.len && rel < r.len + 8 && k.speed > 6) { k.air = true; k.y = r.y0 + r.h; k.vy = k.speed * (r.h / r.L) * 1.35 + 2.5; k.trick = false; sfxFor(k, 'jump'); } }
  else if (!onRamp && !k.air && k.speed > CREST_SPEED && s.slope > 0.02 && s.slope - G.samples[(k.idx + 6) % G.N].slope > CREST_DROP) { k.air = true; k.vy = k.speed * s.slope * 1.1 + 1.0; k.trick = false; sfxFor(k, 'jump'); }
  k.rampPrev = onRamp;
  if (k.air) { if (inp.drift && !k.trick) { k.trick = true; say(k, 'FIGURE !'); } if (k.isAI && !k.trick && Math.random() < dt * 2) k.trick = true; inp.drift = false; }

  const sfA = clamp(Math.abs(k.speed) / baseMax, 0, 1);
  const accel = 26 * S.accel * (1.45 - 0.6 * sfA);   // punchy launch, tapering near top speed
  if (inp.throttle > 0) { if (k.speed < maxSpeed) k.speed = Math.min(maxSpeed, k.speed + accel * dt); }
  else if (inp.brake > 0) {
    // Braking runs straight on into reverse: what is left of the step once the kart has stopped is spent backing up. Stopping
    // dead at 0 used to leave a descent's pull to put a hair of forward speed back every step, so the kart never reversed downhill.
    if (k.speed > 0) { const v = k.speed - BRAKE * dt; k.speed = v >= 0 ? v : Math.max(v * (REVERSE / BRAKE), -baseMax * 0.35); }
    else k.speed = Math.max(k.speed - REVERSE * dt, -baseMax * 0.35);
  }
  else k.speed *= Math.exp(-dt * 0.9);
  // A climb drags, a descent gives -- along the way the kart FACES: `slope` is the road's, in the lap's direction, so a
  // kart turned round on a climb is pulled forward (it faces downhill), not pushed up the hill as it was. A kart left
  // alone under walking pace stays where it is: with no rest at all, a parked kart rolled at a metre a second.
  if (!k.air && k.fly <= 0 && (inp.throttle > 0 || inp.brake > 0 || Math.abs(k.speed) > REST_SPEED)) k.speed -= s.slope * (Math.sin(k.heading) * s.tx + Math.cos(k.heading) * s.tz) * SLOPE_PULL * dt;
  if (k.speed > maxSpeed) k.speed = lerp(k.speed, maxSpeed, 1 - Math.exp(-dt * 2.5));
  if (k.stun > 0) k.speed *= Math.exp(-dt * STUN_DRAG);

  const sf = clamp(Math.abs(k.speed) / baseMax, 0, 1);
  k.steer = lerp(k.steer || 0, inp.steer, 1 - Math.exp(-dt * 11));   // smoothed steering input
  let turnRate = 2.4 * S.handling * k.steer * (0.3 + 0.7 * Math.min(1, sf * 1.6)) * (k.speed < 0 ? -1 : 1);
  if (inp.drift && !k.drift.active && inp.steer !== 0 && k.speed > baseMax * 0.45 && k.stun <= 0 && k.fly <= 0) { k.drift.active = true; k.drift.dir = inp.steer; k.drift.charge = 0; }
  if (k.drift.active) {
    if (!inp.drift || k.speed < baseMax * 0.25 || k.stun > 0) {
      const c = k.drift.charge;
      if (c > DRIFT.super) { k.boost = Math.max(k.boost, 1.1); k.boostPower = 1.45; sfxFor(k, 'boost'); say(k, 'SUPER MINI-TURBO'); tally(k, 'turbos'); }
      else if (c > DRIFT.mini) { k.boost = Math.max(k.boost, 0.55); k.boostPower = 1.3; sfxFor(k, 'boost'); }
      k.drift.active = false; k.drift.charge = 0;
    } else { if (!(k.wallT > 0)) k.drift.charge += dt; turnRate = 2.4 * S.handling * (k.drift.dir * DRIFT.turn + k.steer * DRIFT.steer) * (0.5 + 0.5 * sf); k.speed *= Math.exp(-dt * 0.12); }
  }
  // A stunned kart spins on the spot, then straightens up along the road for
  // its last 0.4 s, so it never comes out of a spin facing the wrong way.
  if (k.stun > 0) { if (k.stun > 0.4) turnRate = 11; else { turnRate = 0; k.heading += wrapAngle(Math.atan2(s.tx, s.tz) - k.heading) * (1 - Math.exp(-dt * 14)); } }
  if (k.air) turnRate *= 0.45;
  else if (G.wet > 0 && k.stun <= 0) turnRate *= 1 - WET_TURN * G.wet;   /* a wet road grips a little less (weather.js) */
  if (k.slip > 0 && k.stun <= 0) { turnRate *= 0.3; k.heading += Math.sin(G.time * 13) * 0.7 * dt; k.speed *= Math.exp(-dt * 0.6); }
  k.heading -= turnRate * dt;

  let moveDir = k.heading; if (k.drift.active) moveDir += k.drift.dir * DRIFT.slip * (1 + WET_SLIDE * G.wet);
  k.pos.x += Math.sin(moveDir) * k.speed * dt; k.pos.z += Math.cos(moveDir) * k.speed * dt;
  // knock-back from a kart-on-kart contact: a sideways shove that dies out in a fraction of a second
  if (k.kx || k.kz) { k.pos.x += k.kx * dt; k.pos.z += k.kz * dt; const f = Math.exp(-dt * 7); k.kx *= f; k.kz *= f; if (Math.abs(k.kx) + Math.abs(k.kz) < 0.05) { k.kx = 0; k.kz = 0; } }
  // a side wind (Marseille's mistral) pushes the kart across the road while its wheels are on it
  if (s.wind && !k.air && k.fly <= 0) { k.pos.x += s.sx * s.wind * dt; k.pos.z += s.sz * s.wind * dt; }

  lateral = (k.pos.x - s.x) * s.sx + (k.pos.z - s.z) * s.sz;
  const limit = hw + 0.1;
  if (Math.abs(lateral) > limit) {
    const over = Math.abs(lateral) - limit; const sg = Math.sign(lateral);
    k.pos.x -= sg * over * s.sx; k.pos.z -= sg * over * s.sz;
    const th = Math.atan2(s.tx, s.tz);
    // Backing up, the kart travels opposite to its heading and is turned along the wall the way it faces, not swung
    // round to the lap's direction; and the wall costs it speed as it does going forward (it used to keep its full
    // reverse speed pressed against a wall, the speedometer reading 47 km/h standing still).
    const back = k.speed < 0;
    const ang = Math.min(Math.abs(wrapAngle(moveDir + (back ? Math.PI : 0) - th)), Math.PI / 2);   // approach angle against the wall
    const into = Math.sin(ang);                                                    // the share of the speed that goes into the wall: 0 along it, 1 head-on
    if (Math.abs(k.speed) > 8 && k.fly <= 0) {
      // the impact, once per contact, by that share: a scrape keeps its speed, a head-on crash loses most of it;
      // then a rub for as long as the kart keeps touching, harder the more it leans in
      if (!(k.wallT > 0)) { k.speed *= 1 - WALL_IMPACT * into; if (into > 0.3) sfxFor(k, 'bump'); }
      else k.speed *= Math.exp(-dt * (WALL_RUB + WALL_LEAN * into));
    }
    k.wallT = WALL_CONTACT;
    const along = back && Math.abs(wrapAngle(th + Math.PI - k.heading)) < Math.abs(wrapAngle(th - k.heading)) ? th + Math.PI : th;
    k.heading += wrapAngle(along - k.heading) * (1 - Math.exp(-dt * (WALL_TURN + WALL_TURN * into)));   // turned along the wall, quicker the more head-on
    // no mini-turbo is charged against a wall: the charge is lost on contact and held at zero while it lasts; a hard hit ends the drift
    k.drift.charge = 0;
    if (k.drift.active && into > 0.45) k.drift.active = false;
  }

  // vertical motion
  if (!k.air) k.y = groundY;
  else { k.vy -= 32 * dt; k.y += k.vy * dt; if (k.y <= groundY) { k.y = groundY; k.air = false; if (k.trick) { k.boost = Math.max(k.boost, 0.7); k.boostPower = 1.35; sfxFor(k, 'boost'); tally(k, 'tricks'); } else k.speed *= 0.94; k.trick = false; } }
  // pits, dash pads
  if (!k.air && !onRamp && k.fly <= 0) {
    if (k.pitGrace <= 0) for (const p of G.pits) { const rel = (k.idx - p.i0 + G.N) % G.N; if (rel < p.len && Math.abs(lateral) < hw) { k.pitGrace = 2;
      if (p.kind === 'water') { k.speed *= 0.3; if (stunKart(k, 0.8)) say(k, 'PLOUF !'); }
      else if (p.kind === 'works') { slow(k, 2.2); k.speed *= 0.6; { say(k, 'ZONE DE TRAVAUX !'); sfxFor(k, 'bump'); } }
      else if (p.kind === 'manif') { if (stunKart(k, 1.0)) say(k, 'PRIS DANS LA MANIF !'); } break; } }
    if (k.padGrace <= 0) for (const p of G.pads) { const rel = (k.idx - p.i0 + G.N) % G.N; if (rel < p.len && Math.abs(lateral) < hw) { k.padGrace = 2; k.boost = Math.max(k.boost, 0.9); k.boostPower = 1.5; sfxFor(k, 'boost'); tally(k, 'pads'); break; } }
  }
  // timers; a spin that runs out gives the kart a short boost and a moment no hit can stun it again (DEC-063)
  const spun = k.stun > 0;
  k.slip = Math.max(0, k.slip - dt); k.confused = Math.max(0, k.confused - dt); k.pitGrace = Math.max(0, k.pitGrace - dt); k.padGrace = Math.max(0, k.padGrace - dt); k.phantom = Math.max(0, k.phantom - dt);
  k.boost = Math.max(0, k.boost - dt); k.stun = Math.max(0, k.stun - dt); k.invincible = Math.max(0, k.invincible - dt); k.hazardGrace = Math.max(0, k.hazardGrace - dt);
  k.slowed = Math.max(0, k.slowed - dt); k.spared = Math.max(0, k.spared - dt); k.fly = Math.max(0, k.fly - dt); k.powerCd = Math.max(0, k.powerCd - dt);
  k.bump = Math.max(0, (k.bump || 0) - dt); k.bumpCd = Math.max(0, (k.bumpCd || 0) - dt);
  k.shield = Math.max(0, (k.shield || 0) - dt); k.rabot = Math.max(0, (k.rabot || 0) - dt); k.capped = Math.max(0, (k.capped || 0) - dt);
  k.hitGrace = Math.max(0, (k.hitGrace || 0) - dt); k.solidCd = Math.max(0, (k.solidCd || 0) - dt); k.wallT = Math.max(0, (k.wallT || 0) - dt);
  if (spun && k.stun <= 0) recover(k);
  if (k.relance > 0) { k.relanceTimer -= dt; if (k.relanceTimer <= 0) { k.relance--; k.relanceTimer = 1.1; k.boost = 0.7; k.boostPower = 1.45; sfxFor(k, 'boost'); } }
  if (!G.replaying && k.god && !k.item && k.itemRolling <= 0 && !k.pendingItem) { k.pendingItem = rollItem(k.rank); k.itemRolling = GOD_ITEM_DELAY; }   // creative mode: the next item is always on its way
  // the roll is the server's: a replay keeps the item the snapshot names
  if (k.itemRolling > 0 && !G.replaying) { k.itemRolling -= dt; if (k.itemRolling <= 0) { landItem(k, k.pendingItem); k.pendingItem = null; if (!k.isAI) { sfxFor(k, 'pick'); hintFor(k, ITEMS[k.item].hint); } else k.itemTimer = rand(0.8, 4); } }

  k.rampSlope = onRamp ? onRamp.slope : k.air ? 0 : Math.atan(s.slope);           // the mesh pitches with the plank or the road
  if (!G.replaying && !G.framePose) updateKartVisual(k, dt, sf);                  // a replayed tick is not drawn, nor one of a displayed frame's fixed steps: the frame poses the kart once (netrace.js, race.js stepRace)
}

/**
 * Each driver's rest height in its kart, read the first time its kart is
 * posed, before anything has moved it: wherever kart.js seated it (0.75 for
 * a race pilot at MOUNT on every body, 1.05 for the tractor's seat anchor).
 * The stun bob goes up from there; it used to set an absolute 0.75, which
 * dropped a driver seated higher by 0.3. Keyed by the driver object, so a
 * pilot swapped into a seat brings its own.
 */
const REST_Y = new WeakMap();
export function driverRest(driver) {
  let y = REST_Y.get(driver);
  if (y === undefined) { y = driver.position.y; REST_Y.set(driver, y); }
  return y;
}

/**
 * Pose kart k's mesh from its state: position, lean, wheels, drift sparks,
 * shield ring, rotor, the stunned driver's bob, the phantom blink, the parts
 * that move on their own and the trail. `sf` is the speed factor the physics
 * step computed. Split out of updateKart so a networked client, which
 * receives the state instead of simulating it, can draw karts exactly the
 * way the simulation does (DEC-014).
 */
export function updateKartVisual(k, dt, sf) {
  const m = k.mesh; const flyY = k.fly > 0 ? Math.min(5, k.fly > 3.5 ? (4 - k.fly) * 10 : k.fly < 0.5 ? k.fly * 10 : 5) : 0;
  // a bumped kart hops and rocks for BUMP_TIME seconds
  const bump = k.bump > 0 ? k.bump / BUMP_TIME : 0; const hop = Math.sin(bump * Math.PI) * 0.45 * (k.bumpPower || 1);
  m.position.set(k.pos.x, k.y + flyY + hop, k.pos.z); m.rotation.y = k.heading; m.rotation.z = k.steer * 0.06 * sf + (k.air && k.trick ? Math.sin(G.time * 12) * 0.5 : 0) + Math.sin(bump * Math.PI * 4) * 0.18 * bump * (k.bumpSide || 1) - (k.air ? 0 : (G.samples[k.idx]?.bank || 0));
  m.rotation.x = k.rampSlope ? -k.rampSlope : k.air ? -clamp(k.vy * 0.035, -0.45, 0.45) : k.fly > 0 ? -0.12 : 0;
  const u = m.userData; u.wheels.forEach((w, i) => { w.rotation.x += k.speed * dt / 0.45; if (i < 2) w.rotation.y = -k.steer * 0.45; });
  const sparkOn = k.drift.active && k.drift.charge > DRIFT.sparks;
  u.sparks.forEach(sp => { sp.visible = sparkOn; sp.material.color.setHex(k.drift.charge > DRIFT.super ? 0xff7a1a : k.drift.charge > DRIFT.mini ? 0xffd34d : 0x7cc4ff); sp.scale.setScalar(0.7 + Math.random() * 0.8); });
  u.ring.visible = k.invincible > 0; if (u.ring.visible) u.ring.rotation.z += dt * 4;
  if (u.shield) { u.shield.visible = k.shield > 0; if (u.shield.visible) { u.shield.rotation.z -= dt * 3; u.shield.position.y = 1.1 + Math.sin(G.time * 4) * 0.15; } }
  u.rotor.visible = k.fly > 0; if (u.rotor.visible) u.blades.forEach(b => { b.rotation.y += dt * 40; });
  u.driver.position.y = driverRest(u.driver) + (k.stun > 0 ? Math.abs(Math.sin(G.time * 20)) * 0.3 : 0);
  if (u.bumpSparks) { const on = bump > 0.35; u.bumpSparks.visible = on; if (on) { u.bumpSparks.rotation.y += dt * 25; u.bumpSparks.scale.setScalar(0.6 + (1 - bump) * 1.4); } }
  m.visible = k.phantom > 0 ? (Math.floor(G.time * 14) % 2 === 0) : true;
  // the parts that move on their own (kart.js), then the trail (trail.js), which lives in world space
  for (const f of u.anim) f(dt, G.time, k);
  if (u.trail) u.trail.update(k, dt);
}

// ---------- Slipstream and rocket start (owner decision D9) ----------
/**
 * The slipstream: a kart that stays `min` to `max` metres behind another,
 * within `side` metres of its line and going the same way, fills its
 * `draft` in `fill` seconds and gains up to `gain` of top speed; out of the
 * wake it empties in `fade` seconds. A reason to race in a pack and to
 * choose when to pull out.
 */
export const DRAFT = Object.freeze({ min: 3, max: 22, side: 2.4, fill: 0.9, fade: 0.5, gain: 0.07, speed: 18 });
/** Fill or empty every kart's `draft` for this step. One pass over the pairs, after the contacts. */
export function updateDraft(dt) {
  for (const k of G.karts) {
    let towed = false;
    if (!k.finished && !k.god && !(k.stun > 0) && !k.air && !(k.fly > 0) && k.speed > DRAFT.speed) {
      const fx = Math.sin(k.heading), fz = Math.cos(k.heading);
      for (const o of G.karts) {
        if (o === k || o.speed < DRAFT.speed || o.fly > 0) continue;
        const dx = o.pos.x - k.pos.x, dz = o.pos.z - k.pos.z, ahead = dx * fx + dz * fz;
        if (ahead < DRAFT.min || ahead > DRAFT.max || Math.abs(dx * fz - dz * fx) > DRAFT.side) continue;
        if (Math.sin(o.heading) * fx + Math.cos(o.heading) * fz < 0.8) continue;          // crossing, not leading
        towed = true; break;
      }
    }
    k.draft = towed ? Math.min(1, k.draft + dt / DRAFT.fill) : Math.max(0, k.draft - dt / DRAFT.fade);
    if (k.draft >= 1 && !k.drafted) { k.drafted = true; sfxFor(k, 'swoosh'); say(k, 'ASPIRATION !'); }
    else if (k.draft <= 0) k.drafted = false;
  }
}
/**
 * The rocket start: the throttle pressed during the countdown's « 1 » (its
 * last `window` seconds) and held to the start is a boost. Held from
 * earlier, as every beginner does, it is an ordinary start and the hint says
 * how. An AI kart gets one by its level's odds (data.js DIFFICULTY.rocket).
 */
export const ROCKET = Object.freeze({ window: 1.0, boost: 1.0, power: 1.4 });
/** The race just started: give kart k its rocket start if it earned one. */
export function launch(k) {
  const canon = k.isAI ? Math.random() < difficultyOf(G.difficulty).rocket : k.revAt > 0 && k.revAt <= ROCKET.window;
  if (canon) { k.boost = Math.max(k.boost, ROCKET.boost); k.boostPower = ROCKET.power; sfxFor(k, 'boost'); say(k, 'DÉPART CANON !'); }
  else if (!k.isAI && !k.god) hintFor(k, 'Départ canon : accélérez quand le « 1 » s’affiche, pas avant (au tactile : tenez le frein, lâchez-le au « 1 »).');
  k.revAt = 0;
}

// ---------- Less frustration (DEC-063) ----------
/** How fast a spinning kart loses its speed (1/s): it keeps about a sixth of it over a full spin, not nothing. */
export const STUN_DRAG = 1.6;
/** The boost a kart gets as its spin ends (seconds, power): it is back in the race at once. */
export const RECOVER_BOOST = 0.6, RECOVER_POWER = 1.35;
/** How long after a spin no hit can stun the kart again: no stun-lock. */
export const HIT_GRACE = 1.6;
/** The top-speed help a human gets by place, from the leader down (6 karts); the field's size stretches it. */
export const CATCH_UP = Object.freeze([1, 1, 1.02, 1.035, 1.05, 1.07]);

/** The top-speed factor for a human in place `rank` (0 = first) of a field of `field` karts. */
export function catchUp(rank, field = 6) {
  if (field <= 1) return 1;
  const f = Math.max(0, Math.min(1, rank / (field - 1)));
  return CATCH_UP[Math.round(f * (CATCH_UP.length - 1))];
}

/** Kart k's spin just ran out: the comeback boost and the grace (the end of a spin that an item cut short is endStun's, which gives neither). */
function recover(k) {
  k.boost = Math.max(k.boost, RECOVER_BOOST); k.boostPower = Math.max(k.boostPower || 1.4, RECOVER_POWER); k.hitGrace = HIT_GRACE;
  sfxFor(k, 'boost');
}

// ---------- Braking ----------
/** How hard the brake slows a kart going forward, and how hard it backs up once stopped (m/s²). Reverse tops out at 35 % of the kart's top speed. */
export const BRAKE = 45, REVERSE = 14;

// ---------- Walls ----------
/** The share of its speed a kart loses hitting a wall head-on; a contact at an angle costs that times the sine of the angle (10 degrees: 11 %, 45: 46 %). */
export const WALL_IMPACT = 0.65;
/** How long a contact lasts once the kart is off the wall (s): touching again sooner is the same contact, and costs no second impact. */
export const WALL_CONTACT = 0.25;
/** The rub while a kart keeps touching a wall (1/s), and what leaning into it adds, times the sine of the angle. */
export const WALL_RUB = 0.3, WALL_LEAN = 2;
/** The top speed along a wall, as a share of the kart's own (a boost, immunity and flight ignore it). At 0.85 a kart
 * held on the throttle with no steering followed the wall round a whole lap for 15 % of its speed (the playtest's
 * "walls as rails"): riding the wall must cost clearly more than a line through the bends does. */
export const WALL_CAP = 0.7;
/** How fast a kart against a wall is turned along it (1/s), doubled head-on. */
export const WALL_TURN = 10;

// ---------- Stuck karts ----------
/** A kart that has moved less than STUCK_DIST metres along the road in STUCK_TIME seconds, while its driver asks it to move, is put back on the road. */
export const STUCK_TIME = 2.5, STUCK_DIST = 4;
/** The speed a kart put back on the road leaves with (m/s), and how long nothing can touch it (s). */
export const UNSTUCK_SPEED = 14, UNSTUCK_GRACE = 1.5;

/**
 * The rescue of a kart that is going nowhere: pinned against an obstacle, a
 * wall or another kart, or turned the wrong way in a corner. Every kart is
 * watched, the opponents and the humans alike; a human who simply is not
 * driving (no throttle, no brake) is left alone, and so is the time a kart
 * spends stunned or on the grid. The kart goes back on the road where it is,
 * on the line of that width that is clearest of the hazards around, facing
 * down the road at UNSTUCK_SPEED, and blinks untouchable for UNSTUCK_GRACE.
 * Part of the step's contract, after updateRanks (race.js simStep): the
 * server's word, like every contact with an obstacle, never a predicted one.
 */
export function recoverStuck(dt) {
  if (G.state !== 'race') return;
  const ds = G.trackLength / G.N || 3;
  for (const k of G.karts) {
    if (k.finished || k.god || k.stun > 0 || k.fly > 0 || k.air) continue;        // not counted, not forgotten either
    if (!k.isAI && !k.driving) { k.stuckT = 0; k.stuckAt = k.progress; continue; }
    if (!(Math.abs(k.progress - k.stuckAt) * G.N * ds <= STUCK_DIST)) /* moved on, or never measured yet: stuckAt starts as NaN */ { k.stuckT = 0; k.stuckAt = k.progress; continue; }
    k.stuckT = (k.stuckT || 0) + dt;
    if (k.stuckT >= STUCK_TIME) { unstick(k); k.stuckT = 0; k.stuckAt = k.progress; }
  }
}

/** Put kart k back on the road at its sample, on the clearest line across the width, facing down the road. */
function unstick(k) {
  const N = G.N, s = G.samples[k.idx], hw = s.hw ?? G.hw, ds = G.trackLength / N || 3;
  // the hazards around, in the road's frame; the line that keeps farthest from all of them, the middle first on a tie
  const near = [];
  for (const h of G.hazards) { hazardRoad(h); const rel = (h.ri - k.idx + N) % N; const along = (rel > N / 2 ? rel - N : rel) * ds; if (along > -12 && along < 30) near.push(h); }
  let lat = 0, best = -Infinity;
  for (const f of [0, -0.3, 0.3, -0.55, 0.55, -0.75, 0.75]) {
    const l = f * (hw - 2); let room = Infinity;
    for (const h of near) room = Math.min(room, Math.abs(h.rl - l) - (h.r || 2));
    room = Math.min(room, 6);                                                         // clear is clear: past six metres the middle wins
    if (room > best + 1e-9) { best = room; lat = l; }
  }
  k.pos.x = s.x + s.sx * lat; k.pos.z = s.z + s.sz * lat; k.y = s.y + lat * s.bank; k.vy = 0; k.air = false; k.trick = false;
  k.heading = Math.atan2(s.tx, s.tz); k.speed = UNSTUCK_SPEED; k.steer = 0; k.kx = 0; k.kz = 0;
  k.drift.active = false; k.drift.charge = 0; k.slip = 0; k.confused = 0;
  k.phantom = UNSTUCK_GRACE; k.hitGrace = UNSTUCK_GRACE; k.hazardGrace = UNSTUCK_GRACE; k.pitGrace = Math.max(k.pitGrace, UNSTUCK_GRACE);
  k.tp = (k.tp || 0) + 1;                                                            // a networked client snaps the kart there (netstate.js)
  if (k.isAI) { k.lane = lat; k.laneTimer = Math.max(k.laneTimer, 1.5); }
  spawnVfx('puff', { kart: k }); sfxFor(k, 'teleport'); say(k, 'REMIS EN PISTE');
}

// ---------- Relief (DEC-050) ----------
/** A crest launches a kart above this speed, when the slope six samples ahead is lower by more than CREST_DROP. */
export const CREST_SPEED = 22, CREST_DROP = 0.10;
/** How much a slope pulls on the speed: m/s² per unit of slope. */
export const SLOPE_PULL = 14;
/** Under this speed (m/s) with no pedal down, a slope no longer moves the kart: it is parked. */
export const REST_SPEED = 2;

// ---------- The god kart ----------
/** How long a god waits for its next item once it has used one, in seconds. */
export const GOD_ITEM_DELAY = 0.6;

/** A god is never slowed, confused, capped, stunned or made to slip: every debuff ends at once. */
function shrugOff(k) { k.slowed = 0; k.confused = 0; k.slip = 0; k.rabot = 0; k.capped = 0; k.stun = 0; }

// ---------- Kart-on-kart contact ----------
/** The top speed under a "Directive européenne": 110 km/h on the speedometer, which reads speed x 3.2. */
export const DIRECTIVE_CAP = 110 / 3.2;

/** How long a bump's hop, rock and sparks last, in seconds. */
export const BUMP_TIME = 0.45;

/**
 * Resolve contact between every pair of karts. Overlap is pushed apart every
 * frame, but the bump itself -- the shove, the speed it costs, the sound, the
 * hop and the sparks -- happens once per contact: a kart that has just been
 * bumped (bumpCd) is only separated until it lets go. The shove goes into the
 * knock-back velocity (kx, kz), which updateKart spends over the next few
 * frames, and the lighter kart takes most of it. The speed lost depends on
 * how head-on the contact was: rubbing door to door costs about 2 %, ramming
 * the kart in front about 10 %.
 */
export function kartCollisions() {
  for (let i = 0; i < G.karts.length; i++) for (let j = i + 1; j < G.karts.length; j++) {
    const a = G.karts[i], b = G.karts[j]; if (a.fly > 0 || b.fly > 0) continue; const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z; const d = Math.hypot(dx, dz);
    if (d < 2.6 && d > 0.001) {
      const push = (2.6 - d) / 2; const nx = dx / d, nz = dz / d; const wa = a.stats.weight, wb = b.stats.weight; const ta = wb / (wa + wb), tb = wa / (wa + wb);
      a.pos.x -= nx * push * 2 * ta; a.pos.z -= nz * push * 2 * ta; b.pos.x += nx * push * 2 * tb; b.pos.z += nz * push * 2 * tb;
      if (a.bumpCd > 0 || b.bumpCd > 0) continue;
      // closing speed along the contact normal, and how much of the motion that is
      const va = (Math.sin(a.heading) * nx + Math.cos(a.heading) * nz) * a.speed, vb = (Math.sin(b.heading) * nx + Math.cos(b.heading) * nz) * b.speed;
      const closing = Math.max(0, va - vb); const headOn = clamp(closing / Math.max(8, Math.abs(a.speed), Math.abs(b.speed)), 0, 1);
      const shove = 7 + closing * 0.55;
      a.kx = (a.kx || 0) - nx * shove * ta * 2; a.kz = (a.kz || 0) - nz * shove * ta * 2;
      b.kx = (b.kx || 0) + nx * shove * tb * 2; b.kz = (b.kz || 0) + nz * shove * tb * 2;
      const loss = 0.02 + 0.08 * headOn;
      a.speed *= 1 - loss * ta * 2; b.speed *= 1 - loss * tb * 2;
      // each kart rocks away from the side it was hit on
      const side = (o, ox, oz) => (Math.sign(Math.cos(o.heading) * ox - Math.sin(o.heading) * oz) || 1);
      const power = clamp(0.6 + headOn, 0.6, 1.6);
      a.bump = BUMP_TIME; a.bumpPower = power * ta * 2; a.bumpSide = side(a, nx, nz); a.bumpCd = 0.3;
      b.bump = BUMP_TIME; b.bumpPower = power * tb * 2; b.bumpSide = side(b, -nx, -nz); b.bumpCd = 0.3;
      if (isFoe(a, b)) { if (a.invincible > 0 && b.invincible <= 0) stunKart(b, 1.2, a); if (b.invincible > 0 && a.invincible <= 0) stunKart(a, 1.2, b); }
      sfxFor(a, 'bump'); sfxFor(b, 'bump');
    }
  }
}
