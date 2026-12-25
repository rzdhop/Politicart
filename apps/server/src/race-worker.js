// One race, stepped headless in its own worker thread (DEC-014).
//
// The engine keeps its state in module singletons (G, the state machine, the
// event queue), so each race gets its own thread and therefore its own copy
// of every module. The thread steps the simulation at a fixed 60 Hz, applies
// each driver's controls, and every second tick (30 Hz) posts a snapshot plus,
// per human slot, the messages and sounds addressed to them and what their
// client needs to correct its predicted kart (DEC-052).
//
// A client numbers every tick it predicts and sends its controls with the
// newest number (one message may stand for several ticks with the same
// controls). Each tick here stands for one tick of the client's: the queued
// controls of that tick, or of the newest one before it if they came late;
// none queued, the last controls go on. `ack` is the number of the controls
// in use and `n` how many ticks they have been applied, so this kart is
// where the client's was after its tick ack + n - 1. Controls that queue up
// more than MAX_AHEAD ticks ahead are caught up on at once; a number at or
// below one already received is dropped (reordered or repeated).
//
// A driver who goes quiet does not drive on for ever on their last controls
// (a hidden tab stops sending, with the throttle still held): after `idle`
// seconds of race with no control held and no press, or no message at all,
// the AI takes the wheel until they touch a control again. While it drives,
// their snapshot carries `afk: 1` and no `ack`/`n`, so their client stops
// predicting a kart it is not driving and draws it from the snapshots. The
// ranking says who was away at the line (`afk`) and for how long (`afkS`).
//
// workerData: { trackIdx, roster: [{ charId, team, isAI, name, god? }], cast, fast, hold, idle, seed }
//   cast: [{ id, name, title, quote, stats, cdMult }], the cast as the main thread has it
//   (the admin's edits, roster.js); this thread's CHARACTERS start at the defaults.
//   fast: step as fast as possible instead of in real time (tests only).
//   hold: how long the clock may wait for the drivers to load, in ms (default 10 s).
//   idle: how long a driver may stay quiet before the AI takes their wheel, in seconds of race (default 10; 0 for never).
//   seed: the race's seed (DEC-049), the one every client was sent; 0 when absent.
// In:  { t: 'input', slot, seq, c: {throttle,brake,left,right,drift}, item, power }
//      { t: 'leave', slot }      the driver left; an AI takes the wheel (a god's kart turns mortal)
//      { t: 'join', slot, entry }  the admin joins the race in progress as a god (DEC-031)
//      { t: 'god', id, cmd, actor }  a god command (godcmd.js); actor is the admin's slot or null
//      { t: 'stop' }
// Out: { t: 'snap', s, per: { [slot]: { ev: [[type, text]], fx: [name], ack, n, me, afk? } }, fx: [name] }
//      s is the snapshot already stringified (encodeSnapshot), once for every player; me is the
//      slot's private block (encodeKartPrivate); ack and n are absent until the slot's first numbered input
//      vfx: the effects of the last few ticks, race-wide (netstate.js encodeVfx): this thread draws none (DEC-053)
//      { t: 'done', ranking, teams }     each ranking row carries afk (the AI held the wheel at the line, or at the end) and afkS (seconds it drove)
//      { t: 'godReply', id, ok, text }
import { parentPort, workerData } from 'node:worker_threads';

import { setSfxSink } from '../../game/src/engine/audio.js';
import { CHARACTERS } from '../../game/src/engine/data.js';
import { drain, resolveFor } from '../../game/src/engine/events.js';
import { applyGodCommand } from '../../game/src/engine/godcmd.js';
import { goalsCount } from '../../game/src/engine/goals.js';
import { useItem } from '../../game/src/engine/items.js';
import { getState, resetMachine } from '../../game/src/engine/machine.js';
import { encodeKartPrivate, encodeSnapshot, markTeleports, thinSnapshot } from '../../game/src/engine/netstate.js';
import { usePower } from '../../game/src/engine/powers.js';
import { encodeVfx } from '../../game/src/engine/netstate.js';
import { setVfxSink } from '../../game/src/engine/vfx.js';
import { endRace, joinField, raceOver, simStep, startField } from '../../game/src/engine/race.js';
import { CFG, G, STEP } from '../../game/src/engine/state.js';
import { placementPoints, teamStandings } from '../../game/src/engine/teams.js';
import { applyCast } from './roster.js';

// 60 Hz / 2 = 30 snapshots a second (DEC-052): measured 0.55 ms of CPU per race-second for the snapshots
// against 0.40 at 20 Hz, on a race costing about 2.8 ms a second in all; 45 kB/s per player, below the 84 of the
// old 20 Hz protocol, for a render delay a third shorter
const SNAP_EVERY = 2;
const MAX_AHEAD = 4;             // queued controls past this many ticks ahead are caught up on at once
const MAX_QUEUE = 16;            // controls kept while the clock holds, at most
// A race nobody can finish still ends. POLITIKART_MAX_RACE_S shortens it (the end-to-end suite does).
// The cap is for a race of the default length: a race the admin lengthens gets a longer one (DEC-031).
const MAX_RACE_TIME = Number(process.env.POLITIKART_MAX_RACE_S) || 12 * 60;
const raceCap = () => MAX_RACE_TIME * Math.max(1, G.laps / CFG.laps);

const { trackIdx, roster, cast = [], fast, hold = 10_000, idle = 20, seed = 0 } = workerData;
/** The share of a race the AI may drive for a driver before the driver counts as away for the whole of it. */
const AWAY_SHARE = 0.35;
const IDLE_TICKS = Math.round(idle * 60);   // quiet for this many race ticks, a driver is away
const IDLE = Object.freeze({ throttle: false, brake: false, left: false, right: false, drift: false });

// ---- set the race up
applyCast(cast, CHARACTERS);
resetMachine('tracks');
G.trackIdx = trackIdx;
startField(roster.map(s => ({ def: CHARACTERS.find(c => c.id === s.charId), isAI: s.isAI, team: s.team, god: s.god === true })), { seed, decor: false });   // the server races, it never looks: no decor to build
// No kart's mesh is posed here (wheels, lean, the pilot's hands): nobody looks, and nothing in the race reads it.
G.framePose = true;

const thin = {}; let whole = true;   // what the snapshots already sent hold, and whether the next one must be whole
const humans = new Map();        // slot -> { c, item, power, usedItem, usedPower, ev, fx, seq, q, ack, n, live, afk, afkTicks, afkAtLine }
/** Seat a human at grid slot `slot`: their controls drive that kart. */
function seat(slot) {
  const h = { c: IDLE, item: 0, power: 0, usedItem: 0, usedPower: 0, ev: [], fx: [], seq: 0, q: [], ack: 0, n: 0, live: 0, afk: false, afkTicks: 0, afkAtLine: null };
  humans.set(slot, h);
  whole = true;                    // their first snapshot must be whole (netstate.js thinSnapshot)
  G.karts[slot].ctrl = () => h.c;
}
roster.forEach((s, slot) => { if (!s.isAI) seat(slot); });
// A client builds the whole circuit before its first frame, and a slow one
// takes longer than the countdown: it would come back to a race already
// started. So the clock waits for every driver's first controls, which a
// client sends only once its first frame is drawn (netrace.js) -- for `hold`
// at most, so a driver who never loads cannot stall the room (DEC-020).
const loading = new Set(fast ? [] : humans.keys());
const slotOf = new Map(G.karts.map((k, i) => [k, i]));
let raceFx = [];
setSfxSink((name, k) => { if (!k) { raceFx.push(name); return; } const h = humans.get(slotOf.get(k)); if (h) h.fx.push(name); });
// Effects are only recorded here, for every client to play (vfx.js): the worker never builds one.
let raceVfx = [];
setVfxSink(e => { raceVfx.push(encodeVfx(e)); });

const bool = v => v === true;
parentPort.on('message', m => {
  if (m.t === 'input') {
    const h = humans.get(m.slot); if (!h) return;
    loading.delete(m.slot);
    const c = m.c ?? {};
    const ctrl = { throttle: bool(c.throttle), brake: bool(c.brake), left: bool(c.left), right: bool(c.right), drift: bool(c.drift) };
    // Safe integers only: Number.isInteger(1e300) is true, and at that size `s++` below no longer changes `s`, so one
    // message would loop for ever, filling the queue until the worker died. Anything else is read as unnumbered.
    let pressed = false;
    if (Number.isSafeInteger(m.item) && m.item > h.item) { h.item = m.item; pressed = true; }
    if (Number.isSafeInteger(m.power) && m.power > h.power) { h.power = m.power; pressed = true; }
    // A control that CHANGES, or a press, is the driver driving: the idle clock starts again, and the AI gives the
    // wheel back. A control merely held is not: touch mode holds the throttle by itself, so a phone left on a table
    // (or a key under a weight) drove the whole race along the walls and was paid for it.
    const was = h.seen;
    const moved = !was || was.throttle !== ctrl.throttle || was.brake !== ctrl.brake || was.left !== ctrl.left || was.right !== ctrl.right || was.drift !== ctrl.drift;
    h.seen = ctrl;
    if (pressed || moved) { h.live = tick; if (h.afk) wake(m.slot, h); }
    if (!Number.isSafeInteger(m.seq)) { h.c = ctrl; return; }       // unnumbered (the tests' drivers): the latest controls drive
    if (m.seq <= h.seq) return;                                     // reordered or repeated
    // the message stands for every tick since the last one received (a frame's ticks share its controls)
    for (let s = Math.max(h.seq + 1, m.seq - MAX_AHEAD); s <= m.seq; s++) h.q.push({ seq: s, c: ctrl });
    if (h.q.length > MAX_QUEUE) h.q.splice(0, h.q.length - MAX_QUEUE);
    h.seq = m.seq;
  } else if (m.t === 'away') {
    const h = humans.get(m.slot), k = G.karts[m.slot];
    if (h && k && !h.afk && !k.god && !k.finished) sleep(m.slot, h);
  } else if (m.t === 'back') {
    const h = humans.get(m.slot); if (!h) return;
    h.live = tick; h.seen = null; if (h.afk) wake(m.slot, h);
    whole = true;
  } else if (m.t === 'leave') {
    const k = G.karts[m.slot]; if (!k || !humans.has(m.slot)) return;
    humans.delete(m.slot); loading.delete(m.slot); k.ctrl = null; k.isAI = true; k.itemTimer = 1; k.god = false;
  } else if (m.t === 'join') {
    // the admin's god kart, mid-race: the next slot, behind the last kart still racing
    const def = CHARACTERS.find(c => c.id === m.entry?.charId);
    if (!def || m.slot !== G.karts.length || !running) return;
    const k = joinField({ def, isAI: false, team: null, god: m.entry.god === true });
    roster.push(m.entry); slotOf.set(k, m.slot); seat(m.slot);
  } else if (m.t === 'god') {
    const actor = Number.isInteger(m.actor) ? G.karts[m.actor] ?? null : null;
    let r; try { r = applyGodCommand(m.cmd, actor); } catch (e) { r = { ok: false, text: 'Commande impossible.' }; console.error('god command failed:', e); }
    parentPort.postMessage({ t: 'godReply', id: m.id, ok: r.ok, text: r.text });
  } else if (m.t === 'stop') {
    running = false; process.exit(0);
  }
});

// ---- the loop
let tick = 0, running = true;

/** The AI takes the wheel of a driver who went quiet; their kart stays theirs. */
function sleep(slot, h) {
  const k = G.karts[slot];
  h.afk = true; k.isAI = true; k.away = true; k.itemTimer = 1;
  h.ev.push(['toast', 'PILOTE AUTOMATIQUE']);
}
/** The driver is back: their controls drive again from the next tick. */
function wake(slot, h) {
  h.afk = false; G.karts[slot].isAI = false; G.karts[slot].away = false;
}
const lastPos = [];               // where each kart was after the last tick, for markTeleports

/**
 * The controls human `h` drives this tick with: the client's tick this one
 * stands for (ack + n), from the queue -- or the newest queued before it,
 * which came late -- else the last ones again. The first tick takes the
 * newest queued, and controls queued too far ahead are caught up on.
 */
function advance(h) {
  const next = h.n ? h.ack + h.n : -1;
  let e = null;
  while (h.q.length && (next < 0 || h.q[0].seq <= next || h.q.length > MAX_AHEAD)) e = h.q.shift();
  if (e) { h.c = e.c; h.n = next < 0 ? 1 : Math.max(1, next - e.seq + 1); h.ack = e.seq; }
  else if (h.n) h.n++;
}

function step() {
  // Item and power presses are edges: each press counts once, and only while racing, as in solo play.
  for (const [slot, h] of humans) {
    const k = G.karts[slot];
    advance(h);
    // the idle clock runs with the race only, and never for a god (the admin's creative mode may well stand still)
    if (getState() !== 'race' || k.god || k.finished) h.live = tick;
    else if (h.afk) h.afkTicks++;
    else if (IDLE_TICKS > 0 && tick - h.live > IDLE_TICKS) sleep(slot, h);
    if (h.item > h.usedItem) { h.usedItem = h.item; if (getState() === 'race') useItem(k); }
    if (h.power > h.usedPower) { h.usedPower = h.power; if (getState() === 'race') usePower(k); }
  }
  simStep(STEP); tick++;
  markTeleports(G.karts, lastPos);
  for (const [slot, h] of humans) if (h.afkAtLine === null && G.karts[slot].finished) h.afkAtLine = h.afk;   // who held the wheel at the line
  for (const e of drain()) {
    for (const [slot, h] of humans) { const text = resolveFor(e, G.karts[slot]); if (text) h.ev.push([e.type, text]); }
  }
  if (tick % SNAP_EVERY === 0) {
    const per = {};
    for (const [slot, h] of humans) {
      // an away driver's kart is the AI's: no echo, so their client does not predict it, and the flag says why
      per[slot] = { ev: h.ev, fx: h.fx, ...(h.afk ? { afk: 1 } : h.n ? { ack: h.ack, n: h.n } : {}), me: encodeKartPrivate(G.karts[slot]) };
      h.ev = []; h.fx = [];
    }
    parentPort.postMessage({ t: 'snap', s: JSON.stringify(thinSnapshot(thin, encodeSnapshot(G, tick), whole)), per, fx: raceFx, vfx: raceVfx });
    whole = false;
    raceFx = []; raceVfx = [];
  }
  if (raceOver() || G.time > raceCap()) { finish(); return false; }
  return true;
}

function finish() {
  running = false;
  endRace();
  // Away: the AI held the wheel at the line, or for more than AWAY_SHARE of the race (waking for the last corner
  // used to be enough to be paid for a race the AI drove).
  const raced = Math.max(1, G.time * 60);
  const away = slot => { const h = humans.get(slot); return h ? { afk: (h.afkAtLine ?? h.afk) || h.afkTicks > AWAY_SHARE * raced, afkS: Math.round(h.afkTicks / 60) } : { afk: false, afkS: 0 }; };
  const ranking = G.karts.map((k, slot) => ({
    ...away(slot),
    slot, name: roster[slot].name, charId: roster[slot].charId, team: k.team, isAI: roster[slot].isAI, god: roster[slot].god === true,
    rank: k.rank, finished: k.finished, time: k.finished ? k.finishTime : null, bestLap: Number.isFinite(k.bestLap) ? k.bestLap : null,
    points: roster[slot].isAI || k.team == null ? 0 : placementPoints(k.rank),
    pickups: k.pickups || 0, goals: goalsCount(k),   // the run's own (DEC-064), paid by settleRace
  })).sort((a, b) => a.rank - b.rank);
  // Teams are scored from the grid, not the karts' live isAI flag: a driver who
  // left handed the kart to the AI, and its place still counts for the team.
  const teams = teamStandings(ranking.map(r => ({ rank: r.rank, team: r.team, isAI: r.isAI, slot: r.slot })))
    .map(t => ({ team: t.team, name: t.name, points: t.points, drivers: t.drivers.map(d => d.kart.slot) }));
  parentPort.postMessage({ t: 'done', ranking, teams });
}

if (fast) {
  const burst = () => { for (let i = 0; i < 600 && running; i++) if (!step()) return; if (running) setImmediate(burst); };
  burst();
} else {
  // One wake-up per snapshot, its SNAP_EVERY steps run back to back just before the snapshot leaves. A step costs
  // about 80 microseconds after another one and about 370 after the thread has slept: waking a cold thread, not
  // simulating, was most of a race's CPU (measured: a race thread went from 37 to 28 ms of CPU a second). Nothing
  // changes on the wire, and an input has up to one step longer to arrive before its tick is simulated.
  const WAKE = SNAP_EVERY * STEP * 1000;
  const holdUntil = performance.now() + hold;
  let due = performance.now() + WAKE;                               // when the next snapshot's steps are due
  const beat = () => {
    if (!running) return;
    const now = performance.now();
    if (loading.size && now < holdUntil) { due = now + WAKE; setTimeout(beat, 16); return; }   // still loading: the clock stands still
    if (now - due > 250) due = now;                                 // the thread stalled: that time is not replayed
    while (now >= due && running) { for (let i = 0; i < SNAP_EVERY; i++) if (!step()) return; due += WAKE; }
    if (running) setTimeout(beat, Math.max(0, due - performance.now()));
  };
  setTimeout(beat, WAKE);
}
