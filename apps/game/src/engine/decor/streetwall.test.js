// The street walls (decor/streetwall.js), headless: where they stand, what
// they cost, and that they keep clear of the road, the sea and the crossing.
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';

import '../decor/all.js';
import { TRACKS } from '../data.js';
import { G, getPoly, togglePoly } from '../state.js';
import { buildTrack } from '../track.js';
import { PAVEMENT, atSea } from './context.js';
import { ATLAS_M, ROWS, STYLES, STYLE_IDS, atlasLayout } from './facade-atlas.js';
import { applyClimate, updateWeather } from '../climate.js';
import { CHUNKS, NIGHT_GLOW, SETBACK, wallAt, walled } from './streetwall.js';

const setPoly = p => { if (getPoly() !== p) togglePoly(); };
afterEach(() => setPoly('high'));
function build(i, opts = {}) {
  const scene = new THREE.Scene(); G.animated = []; G.hazards = []; G.entitySeq = 0; G.trackIdx = i; G.track = TRACKS[i]; G.crowd = []; G.lamps = []; G.disposables = []; G.wetMats = []; G.nightMats = []; G.weather = null; G.layout = null;
  buildTrack(scene, TRACKS[i], { seed: 4, ...opts });
  return scene;
}
const walls = scene => scene.userData.world.children.filter(o => o.name === 'streetwall');
const WALLED = TRACKS.map((t, i) => [t.id, i]).filter(([, i]) => TRACKS[i].streetwall);

describe('the façade atlas', () => {
  it('has a street of houses per style, as wide as the atlas, and rows that fit its height', () => {
    expect(STYLE_IDS).toEqual(['marseille', 'montmartre', 'versailles']);
    for (const id of STYLE_IDS) {
      expect(STYLES[id].houses.reduce((a, h) => a + h.w, 0)).toBeCloseTo(ATLAS_M, 6);
      const L = atlasLayout(id);
      expect(L.houses[0].u0).toBe(0); expect(L.houses.at(-1).u1).toBeCloseTo(1, 6);
      for (const r of Object.values(L.rows)) { expect(r.v0).toBeGreaterThan(0); expect(r.v1).toBeLessThan(1); expect(r.v1).toBeGreaterThan(r.v0); }
      const [u, v] = L.plain(2); expect(u).toBeGreaterThan(L.houses[2].u0); expect(u).toBeLessThan(L.houses[2].u1); expect(v).toBeGreaterThan(L.rows.floors.v0); expect(v).toBeLessThan(L.rows.floors.v1);
    }
    expect(Object.keys(ROWS)).toEqual(['ground', 'ground2', 'floors', 'floors2', 'eave']);
    expect(atlasLayout('nowhere')).toBeNull();
  });
});

describe('the street walls', () => {
  it('name a style the atlas has, on the three circuits that were empty', () => {
    expect(WALLED.map(([id]) => id)).toEqual(['versailles', 'montmartre', 'marseille']);
    for (const [, i] of WALLED) expect(STYLE_IDS).toContain(TRACKS[i].streetwall.style);
  });

  it.each(WALLED)('line %s on both tiers, for a few thousand triangles in a handful of draws', (_id, i) => {
    for (const tier of ['low', 'high']) {
      setPoly(tier);
      const scene = build(i), list = walls(scene), { stats, sides } = walled();
      expect(list.length).toBeGreaterThan(0); expect(list.length).toBeLessThanOrEqual(CHUNKS);
      expect(new Set(list.map(m => m.material)).size).toBe(1);                          // one material, one texture

      const triangles = list.reduce((a, m) => a + m.geometry.index.count / 3, 0);
      expect(triangles).toBe(stats.triangles);
      expect(triangles).toBeLessThan(12000);
      expect(triangles / stats.metres).toBeLessThan(1.6);                               // about a triangle a metre of street
      // a good share of the roadside is walled
      const share = (sides[0].reduce((a, b) => a + b, 0) + sides[1].reduce((a, b) => a + b, 0)) / (2 * G.N);
      expect(share).toBeGreaterThan(0.3);
      for (const m of list) { expect(m.castShadow).toBe(false); expect(m.receiveShadow).toBe(false); }
      // every vertex stands past the pavement of every stretch of the road, and none in the sea
      for (const m of list) {
        const p = m.geometry.attributes.position;
        for (let k = 0; k < p.count; k += 5) {
          const x = p.getX(k), z = p.getZ(k);
          expect(atSea(x, z)).toBe(false);
          let near = Infinity, hw = 0; for (let n = 0; n < G.N; n++) { const s = G.samples[n], d = (s.x - x) ** 2 + (s.z - z) ** 2; if (d < near) { near = d; hw = s.hw; } }
          expect(Math.sqrt(near)).toBeGreaterThan(hw + PAVEMENT);
        }
      }
      // nothing of it is a hazard, and the crossing's street is open
      expect(G.hazards.every(h => h.mesh?.name !== 'streetwall')).toBe(true);
      const cross = G.layout?.features?.find(f => f.t === 'crossing') ?? TRACKS[i].features.find(f => f.t === 'crossing');
      if (cross) { const c = Math.floor(cross.f * G.N); expect(wallAt(c, 1)).toBe(false); expect(wallAt(c, -1)).toBe(false); }
    }
  }, 120000);

  it('stand the same in two builds of a circuit, whatever the race’s seed', () => {
    const [, i] = WALLED[2];
    setPoly('low');
    const a = walls(build(i, { seed: 4 })).map(m => Array.from(m.geometry.attributes.position.array.slice(0, 60)));
    const b = walls(build(i, { seed: 99 })).map(m => Array.from(m.geometry.attributes.position.array.slice(0, 60)));
    expect(b).toEqual(a);
  }, 60000);

  it('light their windows with the night: a town’s walls glow by the weather’s strength, a park’s hedge never', () => {
    const plan = { keys: [{ t: 0, climate: 'noon' }, { t: 10, climate: 'noon' }, { t: 20, climate: 'night' }], needs: { night: true, rain: false } };
    setPoly('low');
    const town = build(WALLED[2][1]), mat = walls(town)[0].material;
    expect(mat.emissiveMap).toBeTruthy();
    expect(G.nightMats.map(m => m.mat)).toEqual([mat]);
    mat.emissiveIntensity = 0.7;                                       // what a night race left on the session's material
    G.scene = town; applyClimate(town, TRACKS[WALLED[2][1]], 'noon', plan);
    expect(mat.emissiveIntensity).toBe(0);                             // noon
    updateWeather(15); expect(mat.emissiveIntensity).toBeCloseTo(NIGHT_GLOW * 0.5, 6);
    updateWeather(30); expect(mat.emissiveIntensity).toBeCloseTo(NIGHT_GLOW, 6);
    const park = build(WALLED[0][1]);
    expect(walls(park)[0].material.emissiveMap).toBeFalsy();
    expect(G.nightMats).toEqual([]);
  }, 60000);

  it('are not built without the decor (the game server), nor on a circuit without the data', () => {
    const [, i] = WALLED[0];
    const scene = build(i, { decor: false });
    expect(scene.userData.world.children.filter(o => o.name === 'streetwall')).toHaveLength(0);
    const plain = TRACKS.findIndex(t => !t.streetwall);
    expect(walls(build(plain))).toHaveLength(0);
    expect(SETBACK).toBeGreaterThanOrEqual(1);
  }, 60000);
});
