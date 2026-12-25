// The circuits' ambient particles (ambient.js), in node: a headless build
// (the game server) makes no emitter and no anchor-driven GPU object; with
// the particles switched on, every circuit builds its systems within the
// budget of both tiers, with finite attributes, the "légers" tier holds
// fewer instances, reduced motion drops what flies, the celebration waits
// for the finish, and the race's teardown frees every emitter.
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AMBIENT, AMBIENT_BUDGET, ambientPlan, ambientStats, celebrate, celebrationPlan, GLOBAL, initAmbient, setAmbientCalm, updateAmbient } from './ambient.js';
import { applyClimate, CLIMATES } from './climate.js';
import { TRACKS } from './data.js';
import { particleTime, setParticlesHeadless } from './gpuparticles.js';
import { G, getPoly, togglePoly } from './state.js';
import { buildTrack } from './track.js';

const IDS = ['elysee', 'bourbon', 'versailles', 'montmartre', 'marseille'];
const setPoly = p => { if (getPoly() !== p) togglePoly(); };
afterEach(() => { setPoly('high'); setParticlesHeadless(true); setAmbientCalm(null); G.player = null; vi.restoreAllMocks(); });

/** Build circuit `id` on tier `poly` from a fixed random sequence, with the particles on (`live`) or headless. */
function build(id, poly, { live = true, seed = 7, calm = false } = {}) {
  setPoly(poly); setParticlesHeadless(!live); setAmbientCalm(calm);
  const real = Math.random; let s = 20261224;
  vi.spyOn(Math, 'random').mockImplementation(() => { if (new Error().stack.includes('generateUUID')) return real(); s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; });
  const i = TRACKS.findIndex(t => t.id === id);
  const scene = new THREE.Scene(); G.animated = []; G.hazards = []; G.lamps = []; G.disposables = []; G.entitySeq = 0; G.trackIdx = i; G.track = TRACKS[i]; G.scene = scene;
  try { buildTrack(scene, TRACKS[i], { seed }); } finally { vi.restoreAllMocks(); }
  return scene;
}
const particlesIn = scene => { const out = []; scene.traverse(o => { if (o.userData.particles) out.push(o); }); return out; };

describe('headless (the game server)', () => {
  it('builds no emitter and registers nothing on any circuit', { timeout: 240000 }, () => {
    for (const id of IDS) {
      const scene = build(id, 'high', { live: false });
      expect(particlesIn(scene), id).toHaveLength(0);
      expect(scene.userData.world.userData.ambient, id).toBeUndefined();
      expect(ambientStats(scene)).toBeNull();
      expect(celebrate(scene)).toBe(0);
    }
  });
  it('keeps the frame hook a no-op', () => {
    setParticlesHeadless(true); const t = particleTime();
    initAmbient(); updateAmbient(0.5); expect(particleTime()).toBe(t);
  });
});

describe('the budgets', () => {
  it('declares counts that fit both tiers on every circuit, rain and celebration included', () => {
    for (const id of IDS) for (const k of [0, 1]) {
      const b = k ? AMBIENT_BUDGET.low : AMBIENT_BUDGET.high, sys = Object.values(AMBIENT[id]);
      // Versailles flies petals by day or fireflies once the lamps are lit, never both
      const either = id === 'versailles' ? Math.min(AMBIENT[id].petals[k], AMBIENT[id].fireflies[k]) : 0;
      const total = sys.reduce((n, c) => n + c[k], 0) - either + GLOBAL.rain[k];
      expect(total, id).toBeLessThanOrEqual(b.instances);
      expect(sys.length - (either ? 1 : 0) + 1, id).toBeLessThanOrEqual(b.draws);
      for (const c of [...sys, ...Object.values(GLOBAL)]) expect(c[1], id).toBeLessThan(c[0]);
    }
  });

  for (const id of IDS) it(id + ': builds its systems within the budget on both tiers, with finite attributes', { timeout: 240000 }, () => {
    const totals = {};
    for (const poly of ['high', 'low']) {
      const scene = build(id, poly), stats = ambientStats(scene), reg = scene.userData.world.userData.ambient, b = AMBIENT_BUDGET[poly];
      expect(stats.draws, poly).toBeGreaterThanOrEqual(2);
      // what a frame can draw at once: the ambient systems and the sky's rain; the celebration only once the race is over
      const all = particlesIn(scene), sum = list => list.reduce((n, e) => n + e.userData.particles.count, 0);
      const standing = all.filter(e => !e.userData.particles.oneShot), k = poly === 'high' ? 0 : 1;
      expect(sum(standing) + GLOBAL.rain[k], poly).toBeLessThanOrEqual(b.instances); expect(standing.length + 1, poly).toBeLessThanOrEqual(b.draws);
      expect(stats.instances).toBe(sum(reg.emitters)); expect(stats.draws).toBe(reg.emitters.length);
      expect(all.length).toBe(reg.emitters.length + reg.celebration.length);   // the rain is the climate's (race.js applies it), counted above
      expect(CLIMATES[reg.climate]).toBeTruthy();
      for (const [name, n] of Object.entries(stats.systems)) expect(n, name).toBe(AMBIENT[id][name][k]);
      expect(stats.celebration.systems).toEqual({ cannon: GLOBAL.cannon[k], fireworks: GLOBAL.fireworks[k] });
      for (const e of all) {
        expect(e.name.startsWith('ambient:')).toBe(true);
        for (const a of Object.values(e.geometry.attributes)) for (let i = 0; i < a.array.length; i++) if (!Number.isFinite(a.array[i])) throw new Error(id + ' ' + e.name + ': a non-finite attribute');
        if (e.frustumCulled) expect(Number.isFinite(e.geometry.boundingSphere.radius), e.name).toBe(true);
        expect(e.userData.reach, e.name).toBeTruthy();
      }
      for (const e of reg.celebration) expect(e.visible).toBe(false);
      totals[poly] = sum(all);
    }
    expect(totals.low).toBeLessThan(totals.high * 0.45);
  });
});

describe('the plan', () => {
  it('follows the climate: fireflies when the lamps are lit and petals by day at Versailles, no mist on the light tier at Bourbon', { timeout: 240000 }, () => {
    build('versailles', 'high');
    const names = c => ambientPlan(TRACKS.find(t => t.id === 'versailles'), c, { calm: false }).map(o => o.name);
    for (const c of ['dusk', 'night']) { expect(names(c)).toContain('fireflies'); expect(names(c)).not.toContain('petals'); }
    for (const c of ['dawn', 'noon', 'golden', 'overcast']) { expect(names(c)).toContain('petals'); expect(names(c)).not.toContain('fireflies'); }
    const bourbon = TRACKS.find(t => t.id === 'bourbon');
    // a race that passes from day to night has both, each marked for its hour; one that stays by day is as before
    const versailles = TRACKS.find(t => t.id === 'versailles'), needs = { night: true, rain: false };
    const turning = ambientPlan(versailles, 'noon', { calm: false, plan: { keys: [{ t: 0, climate: 'noon' }, { t: 60, climate: 'noon' }, { t: 90, climate: 'night' }], needs } });
    expect(turning.find(o => o.name === 'fireflies').when).toBe('night'); expect(turning.find(o => o.name === 'petals').when).toBe('day');
    const steady = ambientPlan(versailles, 'noon', { calm: false, plan: { keys: [{ t: 0, climate: 'noon' }], needs: { night: false, rain: false } } });
    expect(steady.map(o => o.name)).not.toContain('fireflies'); expect(steady.find(o => o.name === 'petals').when).toBeUndefined();
    build('bourbon', 'low'); expect(ambientPlan(bourbon, 'dawn', { calm: false }).map(o => o.name)).not.toContain('mist');
  });

  it('honours reduced motion: nothing that flies, flashes or bursts', { timeout: 240000 }, () => {
    const still = ['fountain', 'spray', 'steam', 'mist', 'gulls', 'pigeons', 'fireflies'];
    for (const id of ['elysee', 'montmartre']) {
      const scene = build(id, 'high', { calm: true }), reg = scene.userData.world.userData.ambient;
      for (const e of reg.emitters) expect(still, id).toContain(e.userData.particles.kind);
      expect(reg.celebration).toHaveLength(0);
      const moving = ambientPlan(TRACKS.find(t => t.id === id), reg.climate, { calm: false });
      expect(reg.emitters.length, id).toBeLessThan(moving.length);
    }
  });

  it('draws the celebration by alpha under the sun and additively at night', { timeout: 240000 }, () => {
    build('elysee', 'high'); const t = TRACKS.find(x => x.id === 'elysee');
    const day = celebrationPlan(t, 'noon'), night = celebrationPlan(t, 'night');
    expect(day.map(o => o.kind)).toEqual(['cannon', 'fireworks']);
    expect(night.find(o => o.kind === 'fireworks').blend).toBe('additive'); expect(day.find(o => o.kind === 'fireworks').blend).not.toBe('additive');
  });
});

describe('a race', () => {
  it('advances one clock and fires the celebration once, when the followed kart finishes', { timeout: 240000 }, () => {
    const scene = build('montmartre', 'high'), reg = scene.userData.world.userData.ambient;
    G.player = { finished: false }; initAmbient();
    updateAmbient(0.25); updateAmbient(0.25); expect(particleTime()).toBeCloseTo(0.5);
    for (const e of reg.celebration) expect(e.visible).toBe(false);
    G.player.finished = true; updateAmbient(0.1);
    for (const e of reg.celebration) { expect(e.visible).toBe(true); expect(e.material.uniforms.uStart.value).toBeCloseTo(0.6); }
    updateAmbient(1); for (const e of reg.celebration) expect(e.material.uniforms.uStart.value).toBeCloseTo(0.6);
    initAmbient(); expect(particleTime()).toBe(0);
  });

  it('rains GPU streaks under an overcast sky when live, one draw that follows the camera', () => {
    setParticlesHeadless(false);
    const scene = new THREE.Scene(); G.disposables = []; applyClimate(scene, {}, 'overcast');
    const rain = []; scene.traverse(o => { if (o.name === 'rain') rain.push(o); });
    expect(rain).toHaveLength(1); expect(rain[0].userData.particles).toMatchObject({ kind: 'rain', count: GLOBAL.rain[0] }); expect(rain[0].frustumCulled).toBe(false);
    const dry = new THREE.Scene(); applyClimate(dry, {}, 'noon'); let n = 0; dry.traverse(o => { if (o.userData.particles) n++; }); expect(n).toBe(0);
  });

  it('frees every emitter with the scene: each geometry and each material is disposed once', { timeout: 240000 }, () => {
    const scene = build('marseille', 'high'), all = particlesIn(scene);
    expect(all.length).toBeGreaterThanOrEqual(4);
    const freed = new Map(all.map(e => [e, { g: 0, m: 0 }]));
    for (const e of all) { e.geometry.addEventListener('dispose', () => freed.get(e).g++); e.material.addEventListener('dispose', () => freed.get(e).m++); expect(G.disposables).toContain(e.material); }
    // what race.js disposeScene does: every geometry in the scene, then every registered disposable
    scene.traverse(o => o.geometry?.dispose()); for (const d of G.disposables) d.dispose(); G.disposables = [];
    for (const [e, f] of freed) { expect(f.g, e.name).toBe(1); expect(f.m, e.name).toBe(1); }
  });
});
