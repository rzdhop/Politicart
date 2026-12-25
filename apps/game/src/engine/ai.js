// AI drivers.
//
// aiInput produces, for one opponent kart, the same {throttle, brake, steer,
// drift} the player's keyboard produces, by aiming at a point ahead on the
// spline with a lane offset and a per-kart skill wobble. Rubber-banding lives
// here too: aiSpeedMul rises when the opponent trails the player and falls
// when it leads, so the field stays in contention over three laps. It also
// decides when an opponent fires its item or its special power.
import { useItem } from './items.js';
import { usePower } from './powers.js';
import { G, hazardRoad } from './state.js';
import { clamp, rand, wrapAngle } from './util.js';
import { spawnVfx } from './vfx.js';

/** How long an opponent winds up before it fires an item or its power: a line of light shows it coming (vfx.js windup). */
export const WINDUP = 0.3;
/**
 * Start the wind-up of kart k's item or power: the tell shows now, the move
 * goes off WINDUP seconds later (aiInput). Its colour is the HUD's: gold for
 * an item, green for a power.
 */
function windUp(k, kind) { k.windup = WINDUP; k.windupKind = kind; spawnVfx('windup', { kart: k, color: kind === 'item' ? 0xf2c14e : 0x9ad04f }); }

// ---------- Steering round what stands on the road ----------
/** How far ahead an opponent looks for something to steer round (m). */
export const AVOID_RANGE = 36;
/** The room it keeps between its centre and an obstacle's edge, and between its centre and a wall (m). */
export const AVOID_CLEAR = 2.4, AVOID_WALL = 2.6;
/** Hazards within this distance along the road of the nearest one are one row with it: a chicane gate, a line of barricades (m). */
export const AVOID_ROW = 8;

/**
 * The lane kart k should take to pass what stands ahead of it, or null when
 * its way is clear. The nearest hazard that lies between where the kart is
 * and where it is heading decides: every hazard in the same row closes its
 * stretch of the road's width, and the kart takes the open gap that is
 * nearest to it -- the widest when none is wide enough. Worked out in the
 * road's own frame (state.js hazardRoad), so the two blocks of a gate are
 * one closed stretch rather than two votes for opposite sides.
 * Returns `{ lane, along, inside }`: the lateral offset to aim for, the
 * distance to the row, and whether the kart is still in front of it.
 */
export function avoidLane(k, lateral, hw) {
  const N = G.N, ds = G.trackLength / N || 3;
  const lo = Math.min(lateral, k.lane) - AVOID_CLEAR, hi = Math.max(lateral, k.lane) + AVOID_CLEAR;
  const alongOf = h => { const rel = (h.ri - k.idx + N) % N; return (rel > N / 2 ? rel - N : rel) * ds; };
  const mine = h => h.owner === k || (h.team != null && h.team === k.team);   // its own and its team's never catch it (items.js)
  let near = null, nearAlong = Infinity;
  for (const h of G.hazards) {
    if (mine(h)) continue;
    const r = h.r || 2, along = alongOf(hazardRoad(h));
    if (along < -r || along > AVOID_RANGE || along >= nearAlong) continue;
    if (h.rl + r > lo && h.rl - r < hi) { near = h; nearAlong = along; }
  }
  if (!near) return null;
  // the row's closed stretches, merged left to right
  const closed = [];
  for (const h of G.hazards) { if (mine(h)) continue; if (Math.abs(alongOf(hazardRoad(h)) - nearAlong) <= AVOID_ROW) { const r = (h.r || 2) + AVOID_CLEAR; closed.push([h.rl - r, h.rl + r]); } }
  closed.sort((a, b) => a[0] - b[0]);
  const min = -(hw - AVOID_WALL), max = hw - AVOID_WALL;
  const gaps = []; let at = min;
  for (const [a, b] of closed) { if (a > at) gaps.push([at, Math.min(a, max)]); if (b > at) at = b; if (at >= max) break; }
  if (at < max) gaps.push([at, max]);
  const inside = closed.some(([a, b]) => lateral > a && lateral < b);
  if (!gaps.length) return { lane: 0, along: nearAlong, inside };
  // the nearest gap wide enough to aim a metre into; none that wide, the widest there is
  let best = null, bestCost = Infinity;
  for (const g of gaps) { const w = g[1] - g[0]; if (w < 1) continue; const cost = lateral < g[0] ? g[0] - lateral : lateral > g[1] ? lateral - g[1] : 0; if (cost < bestCost) { bestCost = cost; best = g; } }
  if (!best) best = gaps.reduce((m, g) => (g[1] - g[0] > m[1] - m[0] ? g : m));
  const inset = Math.min(1, (best[1] - best[0]) / 2);
  return { lane: clamp(lateral, best[0] + inset, best[1] - inset), along: nearAlong, inside };
}

// ---------- AI ----------
/** No AI uses its power before this many seconds of race (owner decision D8): the start is a race, not a volley. */
export const AI_POWER_FROM = 15;
export function aiInput(k, dt, lateral) {
  const N = G.N; const hw = G.samples[k.idx].hw ?? G.hw; let look = 8 + Math.floor(Math.abs(k.speed) / 5);
  k.laneTimer -= dt; if (k.laneTimer <= 0) { k.lane = rand(-8, 7) * (G.hw / 15); k.laneTimer = rand(3, 8); }
  // something stands in the way: its lane is the open gap, held until the row is behind (the random lane waits)
  const dodge = G.hazards.length ? avoidLane(k, lateral, hw) : null;
  let lane;
  if (dodge) {
    k.lane = dodge.lane; k.laneTimer = Math.max(k.laneTimer, 1); lane = dodge.lane;
    // aim no farther than just past the row, so the kart is in its gap when it gets there
    look = clamp(Math.ceil((dodge.along + 6) / (G.trackLength / N || 3)), 4, look);
  } else lane = Math.abs(lateral) > hw - 2.5 ? 0 : clamp(k.lane, -(hw - 5), hw - 5);   // a lane drawn for a wide road is kept inside a narrow one
  const t = G.samples[(k.idx + look) % N];
  const tx = t.x + t.sx * lane, tz = t.z + t.sz * lane;
  const desired = Math.atan2(tx - k.pos.x, tz - k.pos.z);
  const diff = wrapAngle(desired - k.heading);
  let steer = clamp(-diff * 3.2, -1, 1); if (k.confused > 0) steer = clamp(steer + Math.sin(G.time * 9 + k.skill * 100) * 1.1, -1, 1);
  const far = G.samples[(k.idx + (8 + Math.floor(Math.abs(k.speed) / 5)) * 3) % N];
  const curve = Math.abs(wrapAngle(Math.atan2(far.x - k.pos.x, far.z - k.pos.z) - k.heading));
  let throttle = 1; if (curve > 1.05 && Math.abs(k.speed) > 26 * k.stats.speed) throttle = 0;
  // still in front of the row with no time left to clear it: lift
  if (dodge && dodge.inside && dodge.along < Math.abs(k.speed) * 0.45 && Math.abs(k.speed) > 16) throttle = 0;
  const drift = curve > 1.15 && Math.abs(k.speed) > 28 && Math.abs(lateral) < hw - 3;
  // an item or the power is wound up first (WINDUP), then fired: it may have been lost in between, which useItem and usePower check
  if (k.windup > 0) { k.windup -= dt; if (k.windup <= 0) { const kind = k.windupKind; k.windup = 0; k.windupKind = null; if (kind === 'item') useItem(k); else usePower(k); } }
  else if (k.item && k.itemRolling <= 0 && (k.itemTimer -= dt) <= 0) windUp(k, 'item');
  else if (k.powerCd <= 0 && G.state === 'race' && G.time >= AI_POWER_FROM && Math.random() < dt * 0.25 && (k.def.power.id !== 'rattrapage' || k.rank >= 3)) windUp(k, 'power');
  return { throttle, brake: 0, steer, drift };
}
