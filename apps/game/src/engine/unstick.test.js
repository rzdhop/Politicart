// Karts no longer wedge: the opponents steer round a row of obstacles as one
// thing, a chicane gate is one wall with no notch, a kart slides along what it
// touches, and a kart that goes nowhere is put back on the road.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { aiInput, AVOID_CLEAR, avoidLane } from './ai.js';
import { CHARACTERS } from './data.js';
import { drain, resolveFor } from './events.js';
import { obstacleCore, OBSTACLE_LOSS, slideAlong, updateProjectiles } from './items.js';
import { resetMachine, transition } from './machine.js';
import { recoverStuck, STUCK_TIME, UNSTUCK_GRACE, UNSTUCK_SPEED } from './physics.js';
import { raceOver, simStep, startField } from './race.js';
import { G, hazardRoad } from './state.js';

const STEP = 1 / 60;
const def = id => CHARACTERS.find(c => c.id === id);
const ids = ['victor', 'gege', 'maurice', 'capucine', 'hubert', 'lulu'];

/** A grid on circuit `trackIdx` with the race running; the last kart is a human when `human`. */
function race(trackIdx, seed, human = false) {
  resetMachine('tracks'); G.trackIdx = trackIdx;
  startField(ids.map((id, i) => ({ def: def(id), isAI: !(human && i === ids.length - 1), local: human && i === ids.length - 1 })), { seed, decor: false });
  transition('race'); G.countdown = 0; drain();
  return G.karts;
}
/** The first seed whose layout of circuit `trackIdx` has a chicane. */
function chicaneRace(trackIdx, human = false) {
  for (let seed = 1; seed < 40; seed++) { race(trackIdx, seed, human); if (G.hazards.some(h => h.mate)) return seed; }
  throw new Error('no layout with a chicane');
}
function place(k, i, lat, v) {
  const N = G.N; i = (i + N) % N;
  const s = G.samples[i]; k.idx = i; k.pos.x = s.x + s.sx * lat; k.pos.z = s.z + s.sz * lat; k.y = s.y; k.heading = Math.atan2(s.tx, s.tz); k.speed = v; k.progress = k.lap + i / N;
}
const lateralOf = k => { const s = G.samples[k.idx]; return (k.pos.x - s.x) * s.sx + (k.pos.z - s.z) * s.sz; };
/** A stand-in obstacle at sample i, lateral offset lat. */
function block(i, lat, r = 3) {
  const s = G.samples[i]; const h = { id: 9000 + G.hazards.length, type: 'obstacle', x: s.x + s.sx * lat, z: s.z + s.sz * lat, y: s.y, r, life: 1e9, stun: 0, owner: null, team: null, mesh: { parent: null } };
  G.hazards.push(h); return h;
}

describe('steering round what stands on the road', () => {
  it('reads the two blocks of a chicane gate as one closed stretch and takes the open side, from either lane', () => {
    chicaneRace(3);                                           // Montmartre, the narrowest road
    const [k] = G.karts; const gate = G.hazards.find(h => h.mate); const a = hazardRoad(gate), b = hazardRoad(gate.mate);
    const hw = G.samples[a.ri].hw; const side = Math.sign(a.rl + b.rl);       // the side the gate closes
    const edge = side > 0 ? Math.min(a.rl, b.rl) - a.r : Math.max(a.rl, b.rl) + a.r;   // where the open road starts
    for (const lat of [a.rl, b.rl, (a.rl + b.rl) / 2, side * (hw - 3), -side * 2]) {
      place(k, a.ri - 8, lat, 30); k.lane = lat;
      const d = avoidLane(k, lat, hw);
      if (side * lat < side * edge - AVOID_CLEAR) { expect(d).toBe(null); continue; }   // already past the gate's end: nothing to do
      expect(d).not.toBe(null);
      expect(side * d.lane).toBeLessThanOrEqual(side * edge - AVOID_CLEAR + 1e-9);       // clear of the gate's end...
      expect(Math.abs(d.lane)).toBeLessThan(hw - 2);                                      // ...and of the far wall
    }
  });

  it('lets the nearest row decide, not the last hazard listed', () => {
    race(0, 1); const [k] = G.karts; G.hazards = [];
    const hw = G.samples[300].hw;
    block(310, 1.5); block(325, -4);                          // a block just right of the line, then one to the left farther on
    place(k, 300, 0, 30); k.lane = 0;
    const d = avoidLane(k, 0, hw);
    expect(d.lane).toBeLessThan(1.5 - 3 - AVOID_CLEAR + 1e-9);                             // left of the first block: the nearer way round it
    // the same two blocks listed the other way round give the same answer
    G.hazards.reverse();
    expect(avoidLane(k, 0, hw).lane).toBeCloseTo(d.lane, 9);
  });

  it('leaves the lane alone when nothing stands between the kart and where it is heading', () => {
    race(0, 1); const [k] = G.karts; G.hazards = [];
    block(310, 9);
    place(k, 300, -4, 30); k.lane = -2;
    expect(avoidLane(k, -4, G.samples[300].hw)).toBe(null);
    place(k, 320, 9, 30); k.lane = 9;                                                      // the block is behind
    expect(avoidLane(k, 9, G.samples[320].hw)).toBe(null);
  });

  it('aims the opponent at the gap and holds its lane there', () => {
    race(0, 1); const [k] = G.karts; G.hazards = [];
    block(308, 0, 4);
    place(k, 300, 0.5, 30); k.lane = 0; k.laneTimer = 0.01;
    const inp = aiInput(k, STEP, 0.5);
    expect(Math.abs(k.lane)).toBeGreaterThan(4 + AVOID_CLEAR - 1e-9);
    expect(k.laneTimer).toBeGreaterThanOrEqual(1);
    expect(Math.sign(inp.steer)).toBe(Math.sign(k.lane));                                  // steer + is right, lateral + is right
  });
});

describe('solid obstacles', () => {
  it('makes one wall of a chicane gate: a kart between the two blocks is out of both, with no notch to sit in', () => {
    chicaneRace(3); const [k] = G.karts; const h = G.hazards.find(x => x.mate), m = h.mate;
    const mx = (h.x + m.x) / 2, mz = (h.z + m.z) / 2;
    const s = G.samples[hazardRoad(h).ri];
    // just up the road from the gate's middle, where the two discs used to leave a notch
    k.pos.x = mx - s.tx * 1.0; k.pos.z = mz - s.tz * 1.0; k.heading = Math.atan2(s.tx, s.tz); k.speed = 5; k.idx = h.ri; k.y = h.y; k.hazardGrace = 0;
    updateProjectiles(STEP);
    const dSeg = Math.abs((k.pos.x - mx) * s.tx + (k.pos.z - mz) * s.tz);              // distance to the gate's line
    expect(dSeg).toBeGreaterThan(h.r - 0.05);
    // the cores: the centre for a point beyond it, the gate's middle for a point beyond that
    const far = obstacleCore(h, h.x * 2 - mx, h.z * 2 - mz); expect(far.x).toBeCloseTo(h.x, 9); expect(far.z).toBeCloseTo(h.z, 9);
    const c = obstacleCore(h, m.x, m.z); expect(c.x).toBeCloseTo(mx, 6); expect(c.z).toBeCloseTo(mz, 6);
    // the mate mown, the block is a disc again
    G.hazards.splice(G.hazards.indexOf(m), 1);
    expect(obstacleCore(h, m.x, m.z)).toBe(h);
  });

  it('charges the impact once per contact, by how head-on it is, and turns the kart along the surface', () => {
    race(0, 1); const [k] = G.karts; G.hazards = [];
    const h = block(300, 0, 4); const s = G.samples[300]; const along = Math.atan2(s.tx, s.tz);
    // head-on: straight at the centre
    place(k, 300, 0, 30); k.pos.x -= s.tx * 3.9; k.pos.z -= s.tz * 3.9; k.solidCd = 0;
    expect(slideAlong(k, h, STEP)).toBe(true);
    expect(k.speed).toBeCloseTo(30 * (1 - OBSTACLE_LOSS), 6);
    const after = k.speed;
    for (let n = 0; n < 30; n++) { k.pos.x += Math.sin(k.heading) * 0.05; k.pos.z += Math.cos(k.heading) * 0.05; slideAlong(k, h, STEP); }
    expect(k.speed).toBe(after);                                                         // pressing on costs nothing more
    expect(Math.hypot(k.pos.x - h.x, k.pos.z - h.z)).toBeGreaterThanOrEqual(4 - 1e-9);
    // glancing: 15 degrees off the surface costs a quarter of that
    const c15 = Math.cos((15 * Math.PI) / 180), s15 = Math.sin((15 * Math.PI) / 180);
    place(k, 300, 3.9, 30); k.heading = Math.atan2(s.tx * c15 - s.sx * s15, s.tz * c15 - s.sz * s15); k.solidCd = 0;   // the block is on its left: it leans left, into it
    slideAlong(k, h, STEP);
    expect(k.speed).toBeGreaterThan(30 * (1 - OBSTACLE_LOSS * 0.3)); expect(k.speed).toBeLessThan(30);
    // and the heading comes back along the surface while it keeps pressing
    for (let n = 0; n < 40; n++) { k.pos.x -= s.sx * 0.02; k.pos.z -= s.sz * 0.02; slideAlong(k, h, STEP); }
    expect(Math.abs(Math.sin(k.heading - along))).toBeLessThan(0.05);
  });
});

describe('a kart that goes nowhere', () => {
  let events;
  beforeEach(() => { events = []; });
  afterEach(() => { drain(); });
  const wait = s => { for (let n = 0; n < Math.round(s * 60); n++) recoverStuck(STEP); events.push(...drain()); };

  it('is put back on the road, facing down it, untouchable for a moment', () => {
    race(0, 1); const [k] = G.karts; G.hazards = [];
    place(k, 400, 12, 0); k.heading += 2.5; k.stuckAt = undefined;
    wait(STUCK_TIME - 0.2); expect(lateralOf(k)).toBeCloseTo(12, 6);                    // not yet
    wait(0.4);
    const s = G.samples[k.idx];
    expect(lateralOf(k)).toBeCloseTo(0, 6); expect(k.heading).toBeCloseTo(Math.atan2(s.tx, s.tz), 9); expect(k.speed).toBe(UNSTUCK_SPEED);
    expect(k.phantom).toBe(UNSTUCK_GRACE); expect(k.hitGrace).toBe(UNSTUCK_GRACE); expect(k.hazardGrace).toBe(UNSTUCK_GRACE);
    expect(k.tp).toBe(1);                                                                 // a networked client snaps it there
  });

  it('comes back on a line clear of the obstacles around', () => {
    race(0, 1); const [k] = G.karts; G.hazards = [];
    block(402, 0, 4); place(k, 400, 2, 0); k.stuckAt = undefined;
    wait(STUCK_TIME + 0.1);
    expect(Math.abs(lateralOf(k))).toBeGreaterThan(4 + 1);
  });

  it('watches a human who is driving, tells them, and leaves alone one who is not', () => {
    race(0, 1, true); const k = G.player; G.hazards = [];
    place(k, 400, 12, 0); k.stuckAt = undefined; k.driving = false;
    wait(STUCK_TIME * 2); expect(lateralOf(k)).toBeCloseTo(12, 6); expect(k.tp ?? 0).toBe(0);
    k.driving = true;
    wait(STUCK_TIME + 0.1); expect(lateralOf(k)).toBeCloseTo(0, 6);
    expect(events.map(e => resolveFor(e, k)).filter(Boolean)).toContain('REMIS EN PISTE');
  });

  it('does not count the time a kart is stunned, on the grid, or moving', () => {
    race(0, 1); const [k] = G.karts; G.hazards = [];
    place(k, 400, 12, 0); k.stuckAt = undefined; k.stun = 1;
    wait(STUCK_TIME * 2); expect(lateralOf(k)).toBeCloseTo(12, 6);
    k.stun = 0;
    for (let n = 0; n < 400; n++) { place(k, 400 + n, 12, 30); recoverStuck(STEP); }      // driving: never rescued
    expect(k.tp ?? 0).toBe(0);
  });

  it('lets a full grid of opponents finish the chicanes of Montmartre', () => {
    const seed = chicaneRace(3);
    race(3, seed); resetMachine('tracks'); G.trackIdx = 3;
    startField(ids.map(id => ({ def: def(id), isAI: true })), { seed, decor: false });
    let n = 0; while (!raceOver() && n++ < 60 * 400) { simStep(STEP); drain(); }
    expect(G.karts.every(k => k.finished)).toBe(true);
  }, 120_000);
});
