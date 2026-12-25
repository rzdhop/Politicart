// The skyline (decor/skyline.js), headless: three rings and the landmarks a
// circuit's straights point at, in one mesh that the weather tints.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import '../decor/all.js';
import { CLIMATES, SKY_RADIUS, applyClimate, updateWeather } from '../climate.js';
import { TRACKS } from '../data.js';
import { G } from '../state.js';
import { buildTrack } from '../track.js';
import { LANDMARKS, RINGS, SKYLINES, markRect, straights } from './skyline.js';

function build(i, opts = {}) {
  const scene = new THREE.Scene(); G.animated = []; G.hazards = []; G.entitySeq = 0; G.trackIdx = i; G.track = TRACKS[i]; G.crowd = []; G.lamps = []; G.disposables = [];
  G.wetMats = []; G.nightMats = []; G.hazeMats = []; G.weather = null; G.layout = null;
  buildTrack(scene, TRACKS[i], { seed: 4, ...opts });
  return scene;
}
const skyline = scene => scene.children.filter(o => o.name === 'skyline');

describe('the skyline', () => {
  it('is named by every circuit, with a style and landmarks that exist', () => {
    for (const t of TRACKS) {
      expect(SKYLINES[t.skyline?.style], t.id).toBeTruthy();
      for (const m of t.skyline.marks) expect(LANDMARKS[m], m).toBeTruthy();
    }
    expect(RINGS.map(r => r.row)).toEqual(['far', 'city', 'near']);                 // far to near: the draw composes them in that order
    for (const name of Object.keys(LANDMARKS)) { const r = markRect(name); expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.w).toBeLessThanOrEqual(1024); expect(r.y + r.h).toBeLessThanOrEqual(512); expect(r.w / r.h).toBeCloseTo(LANDMARKS[name].w / LANDMARKS[name].h, 6); }
  });

  it.each(TRACKS.map((t, i) => [t.id, i]))('stands round %s in one mesh of a few hundred triangles, inside the sky dome', (_id, i) => {
    const scene = build(i), [mesh] = skyline(scene);
    expect(skyline(scene)).toHaveLength(1);
    expect(scene.userData.decor).not.toContain(mesh);                               // the far culling never hides it
    expect(mesh.geometry.index.count / 3).toBeLessThanOrEqual(3 * 96 + 2 * 3);
    expect(mesh.material.transparent).toBe(true); expect(mesh.material.depthWrite).toBe(false); expect(mesh.frustumCulled).toBe(false);
    const p = mesh.geometry.attributes.position;
    for (let k = 0; k < p.count; k++) expect(Math.hypot(p.getX(k), p.getZ(k))).toBeLessThan(SKY_RADIUS);
    const [far, city, near] = mesh.userData.radii;
    expect(far).toBeGreaterThan(city); expect(city).toBeGreaterThan(near);
    // every vertex of the rings stands outside the loop
    let cx = 0, cz = 0, reach = 0; for (const s of G.samples) { cx += s.x; cz += s.z; } cx /= G.N; cz /= G.N; for (const s of G.samples) reach = Math.max(reach, Math.hypot(s.x - cx, s.z - cz));
    expect(near).toBeGreaterThan(reach + 100);
    // a landmark stands on the axis of a straight, ahead of it
    const lines = straights();
    for (const m of mesh.userData.marks) {
      const line = lines.find(l => Math.abs(l.len - m.straight) < 1e-6), dx = m.x - line.x, dz = m.z - line.z, along = dx * line.dx + dz * line.dz;
      expect(along).toBeGreaterThan(100);
      expect(Math.abs(dx * line.dz - dz * line.dx)).toBeLessThan(1);
    }
    expect(mesh.userData.marks.length).toBeGreaterThan(0);
  }, 60000);

  it('takes the fog’s colour, the day’s light and the night from the weather', () => {
    const i = TRACKS.findIndex(t => t.id === 'montmartre'), scene = build(i), [mesh] = skyline(scene), u = mesh.material.uniforms;
    expect(G.hazeMats).toEqual([mesh.material]);
    const plan = { keys: [{ t: 0, climate: 'noon' }, { t: 10, climate: 'noon' }, { t: 20, climate: 'night' }], needs: { night: true, rain: false } };
    G.scene = scene; applyClimate(scene, TRACKS[i], 'noon', plan);
    expect(u.uHaze.value.getHex()).toBe(CLIMATES.noon.fog.color); expect(u.uLight.value).toBeCloseTo(1, 6); expect(u.uNight.value).toBe(0);
    updateWeather(30);
    expect(u.uHaze.value.getHex()).toBe(CLIMATES.night.fog.color); expect(u.uNight.value).toBe(1); expect(u.uLight.value).toBeLessThan(0.8);
  }, 60000);

  it('is not built without the decor (the game server)', () => {
    expect(skyline(build(0, { decor: false }))).toHaveLength(0);
  });
});
