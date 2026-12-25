// Politikart -- the UI layer's imperative half.
//
// After stage 13 everything the player sees is React (./ui): the six
// screens, the note banner and the HUD, all composed from
// @politikart/ui. What stays here is what must not go through React
// state: the per-frame HUD writer, which pushes the engine's payload into
// the HUD components' imperative handles; the keyboard; and the frame clock.
// The engine lives in ./engine and never touches the DOM: it returns one
// payload per frame (engine/race.js), draws the minimap on the canvas the
// HUD handed it (engine/minimap.js), queues the text it wants shown
// (engine/events.js), reads the controls through a seam (engine/input.js)
// and moves between screens through one state machine (engine/machine.js).
// Element ids are the contract the E2E suite drives (DEC-009).
//
// Three.js is pinned to 0.128.0 to match the r128 build the CDN served (see
// .claude/DECISIONS.md DEC-007).
import '@politikart/ui/styles.css';
// After the design system's sheet, on purpose: for one family the last @font-face whose unicode-range
// holds a character is asked first, so the game's small cut of each font (scripts/subset-fonts.py)
// answers for its copy and the library's full files are fetched only for what the cut lacks.
import './fonts.css';
import './game.css';

import { updateEngine } from './engine/audio.js';
import { createBannerQueue } from './engine/banner.js';
import { loadCustom } from './engine/custom.js';
import { ITEMS, STATUSES } from './engine/data.js';
import { drain, resolveFor } from './engine/events.js';
import { loadGarage } from './engine/garage.js';
import { setInputSource } from './engine/input.js';
import { getState, onTransition } from './engine/machine.js';
import { renderLootbox } from './engine/boxgate.js';
import { cullDecor, endRace, isNetRace, loadRace, netStep, prebuildFrame, prebuildStatus, primeCountdown, raceBudget, raceLoaded, renderRace, setStreaming, stepRace, streamFrame, streamStatus } from './engine/racegate.js';
import { settleUpdates, startUpdates } from './update.js';
import { drawsStage, launching, renderPreview, restStage, stageInfo, stageStill, warmStage } from './engine/stagegate.js';
import { BUDGET_MS as THUMB_BUDGET_MS, setStillProbe, thumbsFrame, thumbStatus } from './engine/thumbs.js';
import { clearCanvas, getRenderer } from './engine/render.js';
import { DRIFT, G } from './engine/state.js';
import { $, clamp, fmtTime } from './engine/util.js';
import { hud } from './ui/Hud.tsx';
import { mountUi } from './ui/mount.tsx';
import { actions } from './ui/store.ts';
import { touchHud } from './ui/TouchControls.tsx';
import { initTouch, installNoContextMenu, isCoarsePointer, isTouchMode, setTouchMode, touchHeld } from './touch.ts';

/* =====================================================================================
   POLITIKART v2 — satirical kart racer with a pun-name parody French political cast.
   Single-file Three.js game: spline tracks, kart physics with drift/mini-turbo,
   political items + one special power per candidate, AI opponents with rubber-banding,
   procedural textures, shadow mapping, WebAudio sound.
   ===================================================================================== */

// ---------- HUD ----------
// Written once per frame from the engine's payload, through the handles the
// React HUD registered when it mounted (ui/Hud.tsx). Every handle guards
// against an unchanged value, so a readout that did not move costs nothing
// at 60 fps, and nothing here ever goes through React state. The minimap is
// not written from here at all: the engine draws it (engine/minimap.js).
let lastItemShown = '', lastPowerReady = null, lastGod = null, lastLayoutShown = '';
function updateHUD(p) {
  const h = hud;
  if (!h.pos || !h.lap || !h.time || !h.item || !h.power || !h.speed || !h.drift || !h.center || !h.wrong) return;
  h.pos.setPosition(p.rank + 1);
  h.lap.setText(lapText(p));
  h.time.setText(fmtTime(p.finished ? p.finishTime : p.time) + (p.bestLap < Infinity ? '  ·  meilleur tour ' + fmtTime(p.bestLap) : ''));
  h.speed.setValue(p.speed * 3.2);
  h.drift.setValue(clamp(p.driftCharge / DRIFT.super, 0, 1)); h.drift.setColor(p.driftCharge > DRIFT.super ? '#ff7a1a' : p.driftCharge > DRIFT.mini ? '#ffd34d' : '#7cc4ff');
  let shown;
  if (p.itemRolling) { const ids = Object.keys(ITEMS); const it = ITEMS[ids[Math.floor(p.time * 16) % ids.length]]; shown = it.icon + '|…'; }
  else if (p.item) shown = ITEMS[p.item].icon + '|' + ITEMS[p.item].name + '|' + (p.itemTier || 'common') + '|' + (p.itemUses || 1); else shown = '·|aucun objet';
  if (shown !== lastItemShown) {
    const landed = lastItemShown.endsWith('|…') && !!p.item;   // the roll just stopped on this item
    lastItemShown = shown; const [ico, nm, tier, uses] = shown.split('|');
    h.item.setItem({ icon: ico, label: nm, filled: !!p.item, tier: p.item ? tier : null, count: Number(uses) || 1 });
    if (landed && tier !== 'common') h.item.flashJackpot?.();   // a rare or mythic item: the jackpot (DEC-065)
  }
  // the run's rewards (DEC-064): the coins carried and the goals
  h.coins?.setCoins(p.coins ?? 0, 10);
  if (p.goals) h.goals?.setGoals(p.goals);
  h.power.setCharge(1 - p.powerCd / p.powerCdMax);
  if (p.powerReady !== lastPowerReady || p.god !== lastGod) { lastPowerReady = p.powerReady; lastGod = p.god; h.power.setReady(p.powerReady); h.power.setKeyHint(p.god ? 'F · MODE DIEU' : p.powerReady ? 'F · PRÊT !' : 'F · recharge'); }
  h.power.setName(p.powerName);
  h.center.setText(p.announce);
  // an event's title is a phrase, not a countdown digit: it is set smaller (game.css #h-center.title), clear of the kart and the toast
  document.getElementById('h-center')?.classList.toggle('title', p.announce.length > 9);
  // the layout the seed drew (DEC-049): its own readout under the countdown (shown at the countdown and in the pause, see onTransition below)
  if (p.layoutName !== lastLayoutShown) { lastLayoutShown = p.layoutName; h.layout?.setName(p.layoutName); }
  h.wrong.setVisible(p.wrongWay);
  // a team race's connection (DEC-052): the round trip and how far behind the others are drawn, coloured by the round trip; hidden in solo play
  h.net?.setLatency(p.net ? { rtt: p.net.rtt ?? null, delay: p.net.delay } : null);
  // the touch buttons carry the item and the power state themselves (the HUD's own slots make way for them)
  touchHud.item?.(shown.split('|')[0], !!p.item && !p.itemRolling);
  touchHud.power?.(1 - p.powerCd / p.powerCdMax, p.powerReady);
  updateHudMotion(p);
}
// Stage 4's HUD motion (DEC-053): the item roulette and its flash, the tinted edges, the statuses' badges.
let lastRolling = null, lastUsed = 0, lastStatusKey = '';
function updateHudMotion(p) {
  const h = hud;
  if (p.itemRolling !== lastRolling) { lastRolling = p.itemRolling; h.item?.setRolling?.(p.itemRolling); }
  if (p.itemUsed !== lastUsed) { if (p.itemUsed > lastUsed) h.item?.flashUsed?.(); lastUsed = p.itemUsed; }
  if (h.vignette) {
    const tone = p.hit > 0.02 ? 'hit' : p.lapFlash > 0.02 ? 'lap' : p.boost ? 'boost' : 'hit';
    h.vignette.setTone(tone); h.vignette.setLevel(Math.max(p.hit, p.lapFlash, p.boost ? 0.22 : 0));
  }
  const key = p.status.map(s => s.id + ':' + (s.count ?? s.time.toFixed(1))).join('|');
  if (key !== lastStatusKey && h.status) { lastStatusKey = key; h.status.setStatuses(p.status.map(s => ({ ...s, icon: STATUSES[s.id].icon, label: STATUSES[s.id].name, tone: STATUSES[s.id].good ? 'good' : 'bad' }))); }
}
// The two text channels the engine's event queue feeds. Toasts go through
// the banner queue (engine/banner.js): one at a time, each held long enough
// to be read, so a burst of events does not flash past (DEC-029). Its clock
// is this writer's frame clock.
const banners = createBannerQueue();
function setHint(t) { if (hud.hint) hud.hint.setText(t); }
const HINT = 'Ramassez une urne pour obtenir un objet.';
/** The lap counter: a one-lap race (DEC-061) counts its themed sections, a longer one (the admin's) its laps. */
function lapText(p) {
  if (p.finished) return 'ARRIVÉE';
  if (p.laps === 1 && p.section) return 'TOUR UNIQUE · SECTEUR ' + (p.section.i + 1) + '/' + p.section.n;
  return 'TOUR ' + Math.min(p.lap + 1, p.laps) + '/' + p.laps;
}
function toast(t) { banners.push(t); }
function tickToast(dt) { const r = banners.tick(dt); if (!r || !hud.toast) return; if (r.show) hud.toast.show(r.show); else if (r.hide) hud.toast.hide(); }

// ---------- Input ----------
const keys = {};
window.addEventListener('keydown', e => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (keys[e.code]) return; keys[e.code] = true;
  // Driving from the keyboard hands the kart back to it: no touch buttons, no auto-acceleration.
  if (DRIVE_KEYS.includes(e.code)) setTouchMode(false);
  // In a team race the server resolves presses (engine/netrace.js); there is no pause either.
  if (['ControlLeft', 'ControlRight', 'KeyE', 'Enter'].includes(e.code)) actions.useItem();
  if (['KeyF', 'ShiftLeft', 'ShiftRight'].includes(e.code)) actions.usePower();
  if (e.code === 'Escape' && !isNetRace()) { if (G.state === 'race' || G.state === 'countdown') actions.pause(); else if (G.state === 'paused') actions.resume(); }
  else if (e.code === 'Escape') actions.askQuit();   // a team race cannot pause: Escape asks whether to leave it
  if (e.code === 'KeyM') actions.toggleMute(false);
  // The admin's god console over the race (DEC-031); the action ignores everyone else.
  if (e.code === 'KeyG' && ['race', 'countdown', 'paused'].includes(G.state)) actions.toggleGodConsole();
  // Enter is the screen's shortcut only where no other button has the focus: a focused button keeps Enter (the
  // browser presses it). A focused roster tile belongs to the roster, so Enter there still goes on; its own click,
  // which would only pick the same candidate again, is cancelled.
  const focused = e.target instanceof Element ? e.target.closest('button, a[href], [role="button"]') : null;
  const onTile = !!focused?.matches('#roster .tile');   // the tiles only: the roster's footer holds Retour and Garage
  const screenEnter = e.code === 'Enter' && (!focused || onTile);
  if (screenEnter && onTile) e.preventDefault();
  // one press, one screen: the state the key found, so "Jouer" does not also press "Choisir le circuit" on the roster it opened
  const at = G.state;
  if (screenEnter && at === 'title') $('b-play').click();
  if (screenEnter && at === 'results') $('b-again').click();
  // The roster: ← → the next candidate, ↑ ↓ the one a row (four tiles) away, wrapping; Enter does what "Choisir le circuit →" does.
  const roster = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[e.code];
  if (G.state === 'select' && roster) actions.stepChar(roster);
  if (at === 'select' && screenEnter) $('b-next1').click();
  // The Politibox: the space bar hurries the opening, like a tap on the stage.
  if (G.state === 'lootbox' && e.code === 'Space') actions.skipOpening();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });
// Any input on the title screen means the player is about to act: the stage's warm-up waits for a quiet moment.
for (const ev of ['keydown', 'pointerdown']) window.addEventListener(ev, () => { titleIdle = 0; }, { passive: true });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
const DRIVE_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'];
/**
 * The keyboard and the touch buttons, merged. In touch mode the kart
 * accelerates by itself unless the brake button is held: there is no
 * accelerate button, so the right thumb only has to brake, drift and fire.
 */
function inputState() {
  const t = touchHeld; const auto = isTouchMode();
  return {
    throttle: !!(keys.ArrowUp || keys.KeyW || (auto && !t.brake)),
    brake: !!(keys.ArrowDown || keys.KeyS || t.brake),
    left: !!(keys.ArrowLeft || keys.KeyA || t.left),
    right: !!(keys.ArrowRight || keys.KeyD || t.right),
    drift: !!(keys.Space || t.drift),
  };
}
// The engine reads the player's controls through this seam rather than the keys map.
setInputSource(inputState);
// The service worker and the move to a newer build (update.js): only while the player is on the title.
startUpdates(() => getState() === 'title');
onTransition(() => settleUpdates());

// A race here starts as soon as its circuit can be raced on, and builds the rest of the decor in its frames (prebuild.js).
setStreaming(true);
initTouch();
// A long press on a menu button is a tap, not a context menu or a selection (the fields keep theirs).
installNoContextMenu();
// Phones and tablets start on the light graphics: shadows and round meshes cost frames a phone cannot spare.
if (isCoarsePointer()) actions.togglePoly();

// ---------- Screens ----------
// The screens and the HUD are React (./ui), subscribed to the machine through
// the store, and the minimap base is rebuilt by the engine when a race
// starts. The one thing the machine still drives from here is the clock's
// catch-up after a pause, so the first frame back is not a 0.05 s jump.
onTransition((to, from) => {
  if (from === 'paused') lastFrame = performance.now();
  // the layout's name shows under the countdown and while paused, never during the race itself
  hud.layout?.setVisible(to === 'countdown' || to === 'paused');
  if (to === 'countdown' && from !== 'paused') { banners.clear(); if (hud.toast) hud.toast.hide(); setHint(HINT); }   // a new race starts with a clean ribbon and the opening hint
  // a race is on screen: the select stage gives back its shadow map and its portrait target until a menu draws it again
  if (to === 'countdown' && from !== 'paused') restStage();
});

// ---------- Screens: mount ----------
// The workshop's saved edits are applied before anything renders, as before.
loadCustom();
loadGarage();
mountUi($('ui'));
// Served by the game server (not GitHub Pages)? Then team races are on offer.
actions.detectServer();

// ---------- Main loop ----------
// The UI owns the clock. The engine steps only while the race is live; while
// paused or on the results the scene is redrawn but not advanced.
let lastFrame = performance.now();
/**
 * Seconds the title screen has sat untouched. Past WARM_AFTER the select
 * stage takes a frame's share of its warm-up behind the title each frame
 * (preview.js warmStage: build it and compile its programs a few at a time,
 * draw it once, then the portraits and the Garage's parts; a no-op once warm
 * for the detail level), so "Jouer" opens the stage without a hitch. Now
 * that the title draws the stage as its backdrop (DEC-070), that drawing is
 * most of the warm-up, and the idle title's share goes to the portraits.
 */
let titleIdle = 0;
/** Frames since the race scene last moved (paused, results): it is redrawn every fifteenth, and at once after a resize. */
let stillFrames = 0;
addEventListener('resize', () => { stillFrames = 0; });
const WARM_AFTER = 0.8;
/** The race chunk is asked for this long after the page's first frame (ms), or when the title is left; asked again later if the request failed. */
const RACE_AFTER = 1000;
let raceAsked = false, raceDue = 0;
/** The work a menu frame may do ahead (the pre-build, then the thumbnails), ms. */
const FRAME_SHARE_MS = 12;
// The thumbnails stand aside on a GPU the select stage's governor stood still (DEC-046).
setStillProbe(stageStill);
function frame(now) {
  requestAnimationFrame(frame);
  // clamped both ways: the first rAF timestamp can predate lastFrame, and a negative step would run time backwards (PLAN 1.2 A.1)
  const dt = Math.max(0, Math.min(0.05, (now - lastFrame) / 1000)); lastFrame = now;
  const state = getState();
  if (state === 'title') { titleIdle += dt; if (titleIdle > WARM_AFTER) setTimeout(warmStage, 0); }
  else titleIdle = 0;
  // The race engine is a chunk of its own (engine/racegate.js), fetched behind the title: once the title has drawn
  // for a second, so its download competes with nothing the first paint needs, or as soon as the title is left.
  // (Wall time, not frames: a slow device draws few frames and needs the head start most.)
  raceDue ||= performance.now() + RACE_AFTER;
  if (!raceAsked && (performance.now() > raceDue || state !== 'title')) { raceAsked = true; loadRace().catch(() => { raceAsked = false; raceDue = performance.now() + 5 * RACE_AFTER; }); }
  // The Politibox owns the canvas while it opens (DEC-037). The roster and the Garage show the
  // turntable, and the title shows the same stage as its backdrop, the player's candidate turning
  // on the podium behind the menu (DEC-070; the stage chunk is fetched on the title's first frame
  // and the plain background shows until it has compiled). Every other menu sits on the plain night
  // background, the canvas cleared to it, but for the circuits' first 1.4 s after "Choisir le
  // circuit →": the stage draws the kart driving off behind the cards, then clears to that
  // background itself (preview.js launch, Q3).
  if (state === 'lootbox') { renderLootbox(dt); return; }
  // The chosen circuit is built ahead, a slice per frame, while the player sits on the circuits, in the lobby or on the
  // results (engine/prebuild.js, DEC-055); the stage's launch keeps its frames to itself. Drawn over or cleared below.
  if (state === 'tracks' || state === 'lobby' || state === 'results') {
    const t0 = performance.now(), launch = launching();
    prebuildFrame({ renderer: getRenderer(), budget: launch ? 0 : undefined });
    // the circuits' thumbnails get what the pre-build left of the frame's share, at most their own budget (engine/thumbs.js)
    if (state === 'tracks' && !launch) { const left = Math.min(THUMB_BUDGET_MS, FRAME_SHARE_MS - (performance.now() - t0)); thumbsFrame({ renderer: getRenderer(), budget: left >= 1.5 ? left : 0 }); }
  }
  if (drawsStage(state) || (state === 'tracks' && launching())) { renderPreview(dt); if (stageInfo()?.ready) actions.stageDrawn(); return; }
  if (state === 'tracks' || state === 'admin' || state === 'lobby' || state === 'account' || state === 'dashboard' || state === 'shop') { clearCanvas(); return; }
  // Paused or on the results the scene no longer moves: it is drawn again a few times a second (and on a resize, which
  // clears the canvas) instead of sixty, which is what keeps a phone left on the results screen from heating.
  if (state === 'paused' || state === 'results') { if (stillFrames++ % 15 === 0) renderRace(); updateEngine(); return; }
  stillFrames = 0;
  if (!raceLoaded()) { clearCanvas(); return; }   // no race without its engine (racegate.js); the machine does not get here without it

  const payload = isNetRace() ? netStep(dt) : stepRace(dt);
  // Routed events (say/tell/hintFor) resolve for the local driver, G.player.
  for (const e of drain()) { const text = resolveFor(e, G.player); if (text === null) continue; if (e.type === 'toast') { if (!G.player?.finished || text.startsWith('ARRIVÉE')) toast(text); }   // past the line, only the finish itself (physics.js onHumanFinish) is said over the celebration
    else if (e.type === 'hint') setHint(text); }
  tickToast(dt);
  updateHUD(payload); updateEngine();
  // The countdown primes the items' materials, a few per frame, so the first throw never stutters (prebuild.js).
  if (state === 'countdown') primeCountdown({ renderer: getRenderer() });
  // A race that started before its decor was built builds the rest here, a share per frame: most of the frame while the
  // karts wait on the grid, half of that once they race. Once it is all there, what the fog hides is no longer drawn.
  if (!streamFrame({ renderer: getRenderer(), budget: state === 'countdown' ? raceBudget() : raceBudget() / 2 })) cullDecor();
  renderRace();
}
requestAnimationFrame(frame);

// --- Test hook -------------------------------------------------------------
// The end-to-end suite needs to reach the results screen, which is otherwise
// unreachable: there is no race time cap, so a race ends only when the player
// completes three laps. The engine's own endRace() is the seam for that. See
// DEC-009 and the note in e2e/game.spec.ts.
// karts() is read-only: which candidate and kart style each grid slot is drawn
// with, so the team-race spec can check that another player's Garage edits
// reached this screen (nothing in the DOM shows a kart's style).
// stage() is read-only too: the select stage as its last frame drew it (preview.js stageInfo): the candidate,
// the podium's yaw, the frame's draw calls, triangles and programs, the model's box on screen, the portraits.
// prebuild() is read-only: the circuit being built ahead (prebuild.js prebuildStatus), its phase and timings.
// stream() is read-only: what a race that started before its decor was built still has to build and prime, null once done.
// drawn() is read-only: the last frame's draw calls and triangles.
// thumbs() is read-only: the circuits' thumbnails (thumbs.js thumbStatus): how many are rendered, the slices' cost.
window.__kr = { programs: () => getRenderer().info.programs.map(p => p.name + ' x' + p.usedTimes + ' ' + p.cacheKey.length), endRace, karts: () => (G.karts || []).map(k => ({ charId: k.def.id, style: { ...k.style } })), stage: () => stageInfo(), prebuild: () => prebuildStatus(), stream: () => streamStatus(), drawn: () => { const { calls, triangles } = getRenderer().info.render; return { calls, triangles }; }, thumbs: () => thumbStatus() };
