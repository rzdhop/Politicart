// The penalty caps (owner decision D8): what limits how much a kart can be
// made to suffer at once, checked on a real circuit in node.
import { describe, expect, it } from 'vitest';

import { aiInput, AI_POWER_FROM } from './ai.js';
import { CHARACTERS } from './data.js';
import { drain, resolveFor } from './events.js';
import { HAZARD_LIFE, SPARED, WARN_S, buildHazard, spawnProjectile, stunKart, updateProjectiles } from './items.js';
import { LINES } from './lines.js';
import { resetMachine, transition } from './machine.js';
import { applyKartPrivate, encodeKartPrivate } from './netstate.js';
import { HIT_GRACE, updateKart } from './physics.js';
import { AMENDEMENT_RANGE, DEBAT_SLOW, applyPower } from './powers.js';
import { startField } from './race.js';
import { G, STEP } from './state.js';
import { SLOW, slow } from './util.js';

const def = id => CHARACTERS.find(c => c.id === id);
const ids = ['victor', 'gege', 'maurice', 'capucine', 'hubert', 'lulu'];
/** A grid on circuit 0 with the race running; `human` is the index of a kart driven by a person (it gets the toasts). */
function race(human = -1) {
  resetMachine('tracks'); G.trackIdx = 0;
  startField(ids.map((id, i) => ({ def: def(id), isAI: i !== human, local: i === human })), { seed: 1, decor: false });
  transition('race'); G.countdown = 0; drain(); G.hazards = [];
  for (const k of G.karts) k.powerCd = 0;
  return G.karts;
}
function place(k, i, lat = 0, v = 30) { const s = G.samples[i]; k.idx = i; k.pos.x = s.x + s.sx * lat; k.pos.z = s.z + s.sz * lat; k.heading = Math.atan2(s.tx, s.tz); k.speed = v; k.progress = k.lap + i / G.N; }
const toasts = k => drain().map(e => resolveFor(e, k)).filter(Boolean);

describe('the gap between two hits', () => {
  it('is HIT_GRACE seconds after a spin ends: 1.6, no stun-lock', () => {
    const [a] = race();
    expect(HIT_GRACE).toBe(1.6);
    expect(stunKart(a, 1)).toBe(true);
    while (a.stun > 0) updateKart(a, STEP);
    expect(a.hitGrace).toBeCloseTo(HIT_GRACE, 1);
    expect(stunKart(a, 1)).toBe(false);                       // a second hit glances off
    for (let n = 0; n < Math.ceil(HIT_GRACE * 60) + 2; n++) updateKart(a, STEP);
    expect(stunKart(a, 1)).toBe(true);
  });
});

describe('dropped obstacles', () => {
  it('stay on the road 15 s at most', () => {
    race();
    expect(HAZARD_LIFE).toBe(15);
    for (const type of ['barricade', 'fakebox', 'lisier', 'lacrymo', 'chatons', 'rondpoint']) expect(buildHazard(type).life, type).toBeLessThanOrEqual(15);
    expect(buildHazard('barricade').life).toBe(15);
    expect(buildHazard('lacrymo').life).toBe(7);              // shorter ones keep their own
  });
});

describe('a power that strikes every opponent', () => {
  it.each(['debat', 'rabot', 'directive'])('%s leaves alone a kart under Immunité, breaks a Langue de bois shield, and spares a kart just hit', id => {
    const [a, b, c, d, e] = race();
    b.invincible = 3; c.shield = 5; stunKart(d, 1);
    applyPower(a, id);
    const field = id === 'debat' ? 'slowed' : id === 'rabot' ? 'rabot' : 'capped';
    expect(b[field]).toBe(0); expect(b.invincible).toBe(3);
    expect(c[field]).toBe(0); expect(c.shield).toBe(0);       // the shield took it
    expect(d[field]).toBe(0); expect(d.spared).toBe(SPARED);
    expect(e[field]).toBeGreaterThan(0);
  });

  it('cannot be stacked: the second one inside SPARED seconds reaches nobody it already reached', () => {
    const [a, b, c] = race();
    applyPower(a, 'rabot');
    expect(b.rabot).toBeGreaterThan(0); expect(b.spared).toBe(SPARED);
    applyPower(c, 'directive');
    expect(b.capped).toBe(0);
    expect(a.capped).toBeGreaterThan(0);                      // the first caster had not been touched
    for (let n = 0; n < Math.ceil(SPARED * 60) + 2; n++) updateKart(b, STEP);
    applyPower(c, 'directive');
    expect(b.capped).toBeGreaterThan(0);
  });

  it('tells a spared human why nothing happened', () => {
    const [a, b] = race(1);
    stunKart(b, 1); drain();
    applyPower(a, 'debat');
    expect(LINES.spared.global).toContain(toasts(b).at(-1));
  });
});

describe('Grand débat', () => {
  it('leaves its listeners 75 % of their top speed, where other slowdowns leave 55 %', () => {
    const [a, b] = race();
    applyPower(a, 'debat');
    expect(b.slowed).toBe(3); expect(b.slowMul).toBe(DEBAT_SLOW); expect(DEBAT_SLOW).toBe(0.75);
    const top = k => { place(k, 100, 0, 5); k.aiSpeedMul = 1; k.ctrl = () => ({ throttle: true, brake: false, left: false, right: false, drift: false }); for (let n = 0; n < 150; n++) { k.slowed = 3; updateKart(k, STEP); } return k.speed; };
    const debated = top(b);
    b.slowMul = SLOW; const braked = top(b);
    expect(debated / braked).toBeGreaterThan(1.25);           // 0.75 / 0.55 = 1.36 at the limit
  });

  it('never softens a harder slowdown already running, and a harder one overrides it', () => {
    const [, b] = race();
    slow(b, 2); slow(b, 3, DEBAT_SLOW);
    expect(b.slowMul).toBe(SLOW); expect(b.slowed).toBe(3);
    b.slowed = 0; slow(b, 3, DEBAT_SLOW); slow(b, 1);
    expect(b.slowMul).toBe(SLOW);
    b.slowed = 0; slow(b, 1, DEBAT_SLOW);
    expect(b.slowMul).toBe(DEBAT_SLOW);                       // a fresh slowdown starts from its own strength
  });

  it('reaches the client’s own kart: the strength travels in the private block only when it is not the usual one', () => {
    const [, b] = race();
    slow(b, 3, DEBAT_SLOW);
    const me = encodeKartPrivate(b); expect(me.sm).toBe(DEBAT_SLOW);
    b.slowed = 0; b.slowMul = SLOW; applyKartPrivate(b, me);
    expect(b.slowMul).toBe(DEBAT_SLOW);
    b.slowed = 0; slow(b, 2); expect(encodeKartPrivate(b).sm).toBeUndefined();
  });
});

describe('Amendement de dernière minute', () => {
  const amender = () => { const ks = race(); const a = ks[0], t = ks[1]; for (const k of ks) k.rank = 5; a.rank = 1; t.rank = 0; return { a, t }; };

  it('swaps places with the kart ahead within AMENDEMENT_RANGE metres of road', () => {
    const { a, t } = amender();
    const gap = Math.floor((AMENDEMENT_RANGE - 5) / (G.trackLength / G.N));
    place(a, 200); place(t, 200 + gap);
    applyPower(a, 'amendement');
    expect(a.idx).toBe(200 + gap); expect(t.idx).toBe(200);
  });

  it('does not reach farther: the caster keeps its place and gets a boost', () => {
    const { a, t } = amender();
    const gap = Math.ceil((AMENDEMENT_RANGE + 10) / (G.trackLength / G.N));
    place(a, 200); place(t, 200 + gap);
    applyPower(a, 'amendement');
    expect(a.idx).toBe(200); expect(t.idx).toBe(200 + gap);
    expect(a.boost).toBeGreaterThan(1);
  });
});

describe('the AI', () => {
  it('uses no power in the first AI_POWER_FROM seconds of a race', () => {
    const ks = race();
    expect(AI_POWER_FROM).toBe(15);
    const rnd = Math.random; Math.random = () => 0;           // the draw that fires the power always succeeds
    try {
      for (G.time = 0; G.time < AI_POWER_FROM - 0.1; G.time += 0.5) for (const k of ks) aiInput(k, STEP);
      expect(ks.every(k => !(k.windup > 0) && k.powerUses === 0)).toBe(true);
      G.time = AI_POWER_FROM + 0.1; for (const k of ks) aiInput(k, STEP);
      expect(ks.some(k => k.windup > 0 && k.windupKind === 'power')).toBe(true);
    } finally { Math.random = rnd; }
  });
});

describe('a projectile', () => {
  it('warns the human it is about to reach, once, WARN_S seconds away', () => {
    const [a, b] = race(1);
    for (const k of G.karts) place(k, 900, 0, 0);            // everyone else out of the way
    place(a, 200, 0, 30); place(b, 200 + Math.round(150 / (G.trackLength / G.N)), 0, 30);
    drain(); spawnProjectile('dossier', a, null);
    const p = G.projectiles.at(-1);
    let said = [], steps = 0, at = null;
    while (G.projectiles.includes(p) && steps++ < 600) {
      updateProjectiles(STEP);
      const t = toasts(b); if (t.length && at === null) at = Math.hypot(b.pos.x - p.x, b.pos.z - p.z);
      said = said.concat(t);
    }
    const alerts = said.filter(t => LINES.alert.dossier.includes(t));
    expect(alerts).toHaveLength(1);
    expect(at).toBeLessThanOrEqual((p.speed - 30) * WARN_S + 2);   // about 38 m at these speeds
    expect(at).toBeGreaterThan(15);
  });

  it('warns nobody on its own side, and no AI', () => {
    const [a, b] = race(0);
    for (const k of G.karts) place(k, 900, 0, 0);
    place(a, 200, 0, 30); place(b, 215, 0, 30);
    drain(); spawnProjectile('dossier', a, null);
    for (let n = 0; n < 30; n++) updateProjectiles(STEP);
    expect(toasts(a).filter(t => t.startsWith('ATTENTION') || t.startsWith('ALERTE'))).toHaveLength(0);
  });
});
