// The circuits' climates (DEC-051): every preset builds headless with the
// same three lights (no program recompiles between races, PLAN A.4), sets
// the scene's fog and background, lights the lamps and the karts only at
// dusk and at night, rains only under an overcast sky, and noon is the race
// as it was lit before climates existed.
import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';

import { CLIMATE_IDS, CLIMATES, LEGACY, SHADOW_HALF, SHADOW_MAP, WET_ROUGHNESS, WET_SHADE, aimSun, applyClimate, headlightCone, nightVisible, pickClimate, sunOffset, updateWeather } from './climate.js';
import { TRACKS } from './data.js';
import { chooseLayout } from './layout.js';
import { resetMachine } from './machine.js';
import { simStep, startRace } from './race.js';
import { G } from './state.js';

const lightsOf = scene => scene.children.filter(o => o.isLight).map(o => o.type);
const named = (scene, name) => { const out = []; scene.traverse(o => { if (o.name === name) out.push(o); }); return out; };
/** A fresh scene with the race's per-scene lists reset, and `heads` lamp heads registered at world positions. */
function fresh(heads = []) {
  const scene = new THREE.Scene();
  G.lamps = heads.map(([x, y, z]) => { const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5)); head.position.set(x, y, z); scene.add(head); return { head, rise: 6.4 }; });
  G.animated = []; G.disposables = []; G.layout = null; G.wetMats = []; G.nightVis = []; G.weather = null; G.scene = scene;
  return scene;
}

describe('the climate presets', () => {
  it('are the six of the plan, each complete', () => {
    expect(CLIMATE_IDS).toEqual(['dawn', 'noon', 'golden', 'dusk', 'night', 'overcast']);
    for (const c of Object.values(CLIMATES)) {
      expect(c.sky).toHaveLength(3);
      expect(c.sun).toMatchObject({ color: expect.any(Number), intensity: expect.any(Number), elevation: expect.any(Number), azimuth: expect.any(Number) });
      expect(c.hemi).toHaveLength(3); expect(c.ambient).toHaveLength(2);
      expect(c.fog.near).toBeLessThan(c.fog.far);
      expect(c.clouds.count).toBeGreaterThan(0);
      expect(typeof c.lampsOn).toBe('boolean'); expect(typeof c.rain).toBe('boolean');
    }
  });

  it('light the lamps at dusk and at night only, and rain only under an overcast sky', () => {
    for (const id of CLIMATE_IDS) {
      expect(CLIMATES[id].lampsOn).toBe(id === 'dusk' || id === 'night');
      expect(CLIMATES[id].rain).toBe(id === 'overcast');
    }
  });

  it('keep the sun at the legacy distance from the kart, and noon is the legacy light', () => {
    for (const id of CLIMATE_IDS) { const o = sunOffset(CLIMATES[id].sun); expect(Math.hypot(o.x, o.y, o.z)).toBeCloseTo(246.6, 0); expect(o.y).toBeGreaterThan(40); }
    const noon = sunOffset(CLIMATES.noon.sun);
    expect(Math.abs(noon.x - 120)).toBeLessThan(0.5); expect(Math.abs(noon.y - 200)).toBeLessThan(0.5); expect(Math.abs(noon.z - 80)).toBeLessThan(0.5);
    expect(CLIMATES.noon.fog).toEqual({ color: 0xc9dff2, near: 220, far: 700 });
    expect(CLIMATES.noon.hemi).toEqual([0xdfefff, 0x55663a, 0.55]);
    expect(CLIMATES.noon.sun).toMatchObject({ color: 0xfff4d6, intensity: 1.15 });
  });
});

describe('applyClimate, headless', () => {
  beforeEach(() => { fresh(); });

  it.each(CLIMATE_IDS)('%s builds the same three lights, in the same order, and never a point light', id => {
    const scene = fresh([[10, 6.4, 0]]);
    const { sun, preset } = applyClimate(scene, {}, id);
    expect(preset).toBe(CLIMATES[id]);
    expect(lightsOf(scene)).toEqual(['HemisphereLight', 'AmbientLight', 'DirectionalLight']);
    let lights = 0; scene.traverse(o => { if (o.isLight) lights++; expect(o.isPointLight).toBeFalsy(); expect(o.isSpotLight).toBeFalsy(); });
    expect(lights).toBe(3);
    expect(sun.isDirectionalLight).toBe(true); expect(G.sun).toBe(sun);
    expect(sun.shadow.mapSize.x).toBe(SHADOW_MAP); expect(sun.shadow.camera.left).toBe(-SHADOW_HALF);
    expect(2 * SHADOW_HALF / SHADOW_MAP).toBeCloseTo(220 / 2048, 2);   // the texel the box had at 110 m on 2,048
    expect(G.climate.id).toBe(id);
  });

  it.each(CLIMATE_IDS)('%s sets the fog, the background and the sun from its preset', id => {
    const scene = fresh(), c = CLIMATES[id];
    applyClimate(scene, {}, id);
    expect(scene.fog).toBeInstanceOf(THREE.Fog);
    expect(scene.fog.color.getHex()).toBe(c.fog.color); expect(scene.fog.near).toBe(c.fog.near); expect(scene.fog.far).toBe(c.fog.far);
    expect(scene.background.getHex()).toBe(c.fog.color);
    const o = sunOffset(c.sun); expect(G.sunOffset).toEqual(o);
    expect(G.sun.position.toArray()).toEqual([o.x, o.y, o.z]);
    expect(G.sun.color.getHex()).toBe(c.sun.color); expect(G.sun.intensity).toBe(c.sun.intensity * Math.PI);
    expect(named(scene, 'sky')).toHaveLength(1);
    expect(named(scene, 'disc')).toHaveLength(c.disc ? 1 : 0);
    expect(named(scene, 'cloud')).toHaveLength(c.clouds.count);
  });

  it('aims the sun on its shadow map\'s texel grid: same direction, less than a texel from the point asked, whole texels between two aims', () => {
    for (const id of CLIMATE_IDS) {
      applyClimate(fresh([[10, 6.4, 0]]), {}, id);
      const sun = G.sun, off = G.sunOffset, texel = 2 * SHADOW_HALF / SHADOW_MAP, at = [];
      // the axes three gives the shadow camera: it sits at the light and looks at the target, y up
      const cam = new THREE.Object3D(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
      for (const p of [[0, 0, 0], [12.3456, 4.2, -77.01], [12.3956, 4.2, -77.01], [512.7, 31.9, 1204.33], [-0.049, 0, 0.049]]) {
        aimSun(sun, off, p[0], p[1], p[2]);
        const t = sun.target.position;
        expect(sun.position.clone().sub(t).distanceTo(new THREE.Vector3(off.x, off.y, off.z))).toBeLessThan(1e-6);
        expect(t.distanceTo(new THREE.Vector3(...p))).toBeLessThan(texel);
        cam.position.copy(sun.position); cam.lookAt(t); cam.updateMatrixWorld(); cam.matrixWorld.extractBasis(x, y, z);
        for (const axis of [x, y]) { const u = t.dot(axis) / texel; expect(Math.abs(u - Math.round(u))).toBeLessThan(1e-3); }
        at.push(t.clone());
      }
      expect(at[2].distanceTo(at[1])).toBeLessThan(texel * 1.5);   // 5 cm on: the same texel or the next one
    }
  });

  it('folds each cloud into one mesh that drifts east and wraps', () => {
    const scene = fresh();
    applyClimate(scene, {}, 'noon');
    const clouds = named(scene, 'cloud');
    for (const g of clouds) { const meshes = []; g.traverse(o => { if (o.isMesh) meshes.push(o); }); expect(meshes).toHaveLength(1); }
    expect(G.animated).toHaveLength(clouds.length);
    const x0 = clouds[0].position.x; G.animated[0](1); expect(clouds[0].position.x).toBeCloseTo(x0 + 2.5, 5);
    clouds[0].position.x = 1200; G.animated[0](0.01); expect(clouds[0].position.x).toBe(-1140);
  });

  it('lights the registered lamp heads at night, in two draws, and leaves them dark at noon', () => {
    const heads = [[10, 6.4, 0], [-30, 6.4, 50], [120, 6.4, -80]];
    const night = fresh(heads); applyClimate(night, {}, 'night');
    const glow = named(night, 'lampGlow'), pool = named(night, 'lampPool');
    expect(glow).toHaveLength(1); expect(pool).toHaveLength(1);
    expect(glow[0].geometry.index.count).toBe(heads.length * 2 * 6);     // two crossed quads per head
    expect(pool[0].geometry.index.count).toBe(heads.length * 6);
    for (const m of [glow[0], pool[0]]) { expect(m.material.blending).toBe(THREE.AdditiveBlending); expect(m.material.depthWrite).toBe(false); expect(m.isLight).toBeFalsy(); }
    // the pool sits at the lamp's foot, under its head
    const p = pool[0].geometry.attributes.position; expect(p.getY(0)).toBeCloseTo(6.4 - 6.4 + 0.42, 5);
    const noon = fresh(heads); applyClimate(noon, {}, 'noon');
    expect(named(noon, 'lampGlow')).toHaveLength(0); expect(named(noon, 'lampPool')).toHaveLength(0);
    const none = fresh(); applyClimate(none, {}, 'night');
    expect(named(none, 'lampGlow')).toHaveLength(0);
  });

  it('rains only under an overcast sky: a streak cylinder that follows the player', () => {
    const overcast = fresh(); applyClimate(overcast, {}, 'overcast');
    const rain = named(overcast, 'rain'); expect(rain).toHaveLength(1);
    G.player = { pos: { x: 40, z: -20 } };
    const follow = G.animated[G.animated.length - 1]; follow(0.5);
    expect(rain[0].position.x).toBe(40); expect(rain[0].position.z).toBe(-20);
    expect(rain[0].material.map.offset.y).toBeLessThan(0);
    const noon = fresh(); applyClimate(noon, {}, 'noon'); expect(named(noon, 'rain')).toHaveLength(0);
  });

  it('falls back to noon on an unknown id and registers what it allocates for disposal', () => {
    const scene = fresh();
    expect(applyClimate(scene, {}, 'monsoon').id).toBe('noon');
    expect(G.climate.id).toBe('noon');
    expect(G.disposables.length).toBeGreaterThanOrEqual(3);            // the dome's, the disc's and the clouds' materials (the stars' map is the session's)
    for (const d of G.disposables) expect(typeof d.dispose).toBe('function');
  });

  it('picks the layout\'s climate, else the track\'s first, else noon', () => {
    G.layout = null;
    expect(pickClimate({})).toBe('noon');
    expect(pickClimate({ climates: ['dusk', 'noon'] })).toBe('dusk');
    G.layout = { climate: 'night' }; expect(pickClimate({ climates: ['dusk'] })).toBe('night');
    expect(applyClimate(fresh(), { climates: ['golden'] }).id).toBe('golden');
    G.layout = null;
  });

  it('makes the headlight cone an unlit additive quad in the kart\'s frame, not a light', () => {
    const cone = headlightCone();
    expect(cone.isMesh).toBe(true); expect(cone.isLight).toBeFalsy(); expect(cone.children).toHaveLength(0);
    expect(cone.material.blending).toBe(THREE.AdditiveBlending); expect(cone.material.transparent).toBe(true);
    const p = cone.geometry.attributes.position;
    expect(p.getZ(0)).toBeCloseTo(1.9, 5); expect(p.getZ(2)).toBeCloseTo(11, 5);   // from just ahead of the nose to 11 m out
    expect(Math.abs(p.getX(2))).toBeGreaterThan(Math.abs(p.getX(0)));             // widening
  });
});

describe('the weather during a race (D14)', () => {
  const hexOf = c => c.getHex();
  /** noon until 50 s, overcast by 80 s, then night from 120 to 150 s. */
  const plan = { keys: [{ t: 0, climate: 'noon' }, { t: 50, climate: 'noon' }, { t: 80, climate: 'overcast' }, { t: 120, climate: 'overcast' }, { t: 150, climate: 'night' }], needs: { night: true, rain: true } };
  const built = () => {
    const scene = fresh([[0, 6, 0], [10, 6, 0]]);
    const road = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }); G.wetMats = [{ mat: road, color: 0xffffff, roughness: 0.95 }];
    applyClimate(scene, { dim: { noon: 0.8 } }, 'noon', plan);
    return { scene, road };
  };

  it('builds at the start everything the plan will show, at zero strength, and shows the start', () => {
    const { scene, road } = built();
    expect(lightsOf(scene).sort()).toEqual(['AmbientLight', 'DirectionalLight', 'HemisphereLight']);
    expect(named(scene, 'lampGlow')).toHaveLength(1); expect(named(scene, 'lampPool')).toHaveLength(1); expect(named(scene, 'rain')).toHaveLength(1);
    expect(named(scene, 'lampGlow')[0].material.opacity).toBe(0);
    expect(named(scene, 'rain')[0].material.opacity).toBe(0);
    expect(named(scene, 'cloud')).toHaveLength(CLIMATES.overcast.clouds.count);                       // the most any of its skies has
    expect(named(scene, 'cloud').filter(c => c.visible)).toHaveLength(CLIMATES.noon.clouds.count);
    expect(hexOf(G.sun.color)).toBe(CLIMATES.noon.sun.color);
    expect(G.sun.intensity).toBeCloseTo(CLIMATES.noon.sun.intensity * 0.8 * LEGACY, 6);               // the circuit's correction for noon
    expect(G.climate).toMatchObject({ id: 'noon', lampsOn: true, rain: true });                       // what to build, for the whole race
    expect(G.weather).toMatchObject({ night: 0, rain: 0, wet: 0 });
    expect(road.roughness).toBe(0.95);
  });

  it('draws a glow hidden at the start through the first frames, then hides it until the night', () => {
    const { scene } = built(), glow = named(scene, 'lampGlow')[0], drops = named(scene, 'rain')[0];
    expect(glow.visible).toBe(true); expect(drops.visible).toBe(true);                               // compiled before the race
    for (let i = 0; i < 4; i++) updateWeather(0);
    expect(glow.visible).toBe(false); expect(drops.visible).toBe(false);
    updateWeather(65); expect(drops.visible).toBe(true); expect(drops.material.opacity).toBeCloseTo(0.3, 6);
    updateWeather(135); expect(glow.visible).toBe(true); expect(glow.material.opacity).toBeCloseTo(0.85 * 0.5, 6);
    updateWeather(200); expect(glow.material.opacity).toBeCloseTo(0.85, 6); expect(drops.visible).toBe(false);
  });

  it('moves the same lights, sky and fog from one preset to the next, and builds nothing while it does', () => {
    const { scene, road } = built();
    for (let i = 0; i < 4; i++) updateWeather(0);
    const before = { children: scene.children.length, disposables: G.disposables.length, animated: G.animated.length, sun: G.sun, offset: G.sunOffset };
    const sky = named(scene, 'sky')[0].material.uniforms;
    for (let t = 0; t <= 200; t += 0.25) updateWeather(t);
    expect([scene.children.length, G.disposables.length, G.animated.length]).toEqual([before.children, before.disposables, before.animated]);
    expect(lightsOf(scene)).toHaveLength(3);
    expect(G.sun).toBe(before.sun); expect(G.sunOffset).toBe(before.offset);                         // the same objects, moved
    // at the end: the night preset, with no correction (the circuit has none for the night)
    const n = CLIMATES.night, off = sunOffset(n.sun);
    expect(hexOf(G.sun.color)).toBe(n.sun.color); expect(G.sun.intensity).toBeCloseTo(n.sun.intensity * LEGACY, 6);
    expect(G.sunOffset.x).toBeCloseTo(off.x, 6); expect(G.sunOffset.y).toBeCloseTo(off.y, 6);
    expect(hexOf(scene.fog.color)).toBe(n.fog.color); expect(scene.fog.far).toBe(n.fog.far); expect(hexOf(scene.background)).toBe(n.fog.color);
    expect([hexOf(sky.uTop.value), hexOf(sky.uMid.value), hexOf(sky.uHorizon.value), sky.uStars.value]).toEqual([...n.sky, 1]);
    expect(named(scene, 'cloud').filter(c => c.visible)).toHaveLength(n.clouds.count);
    expect(named(scene, 'disc')[0].scale.x).toBeCloseTo(n.disc.r / CLIMATES.noon.disc.r, 6);
    // halfway into the first change the sun is between the two, and the disc is shrinking towards the overcast sky's none
    updateWeather(65);
    expect(G.sun.intensity).toBeCloseTo((CLIMATES.noon.sun.intensity + CLIMATES.overcast.sun.intensity) / 2 * 0.9 * LEGACY, 6);
    expect(named(scene, 'disc')[0].scale.x).toBeCloseTo(0.5, 6);
    updateWeather(100); expect(named(scene, 'disc')[0].visible).toBe(false);
    // the road: dark and smooth at its wettest, dry again a minute after the rain
    expect(road.roughness).toBeCloseTo(WET_ROUGHNESS, 6); expect(road.color.r).toBeCloseTo(WET_SHADE, 6);
    updateWeather(150 + 60); expect(road.roughness).toBeCloseTo(0.95, 6); expect(road.color.r).toBe(1);
  });

  it('costs nothing outside a change: the same instant twice writes nothing', () => {
    built();
    for (let i = 0; i < 4; i++) updateWeather(10);
    G.sun.intensity = 123;                                              // a mark: a second call at a steady instant leaves it
    updateWeather(20);
    expect(G.sun.intensity).toBe(123);
    updateWeather(60);                                                  // in a change: written again
    expect(G.sun.intensity).not.toBe(123);
  });

  it('shows what belongs to the night after dark and what belongs to the day before it, both drawn through the first frames', () => {
    const { scene } = built(), fireflies = new THREE.Object3D(), petals = new THREE.Object3D();
    scene.add(fireflies, petals); nightVisible(fireflies, true); nightVisible(petals, false);
    updateWeather(0); expect([fireflies.visible, petals.visible]).toEqual([true, true]);          // priming
    for (let i = 0; i < 4; i++) updateWeather(0);
    expect([fireflies.visible, petals.visible]).toEqual([false, true]);
    updateWeather(200); expect([fireflies.visible, petals.visible]).toEqual([true, false]);
    const late = nightVisible(new THREE.Object3D(), false); expect(late.visible).toBe(false);     // registered once the race is lit: set at once
  });

  it('a race whose plan never reaches night or rain builds neither', () => {
    const scene = fresh([[0, 6, 0]]);
    applyClimate(scene, {}, 'noon', { keys: [{ t: 0, climate: 'noon' }, { t: 40, climate: 'noon' }, { t: 70, climate: 'golden' }], needs: { night: false, rain: false } });
    expect(named(scene, 'lampGlow')).toHaveLength(0); expect(named(scene, 'rain')).toHaveLength(0);
    expect(G.climate.lampsOn).toBe(false);
  });

  it('follows the layout’s plan when the race has one, and a steady sky otherwise', () => {
    const track = TRACKS[0];
    let seed = 1; while (chooseLayout(track, seed).weather.keys.length < 3) seed++;
    const scene = fresh(); G.layout = chooseLayout(track, seed);
    applyClimate(scene, track);
    expect(G.weather.plan).toBe(G.layout.weather);
    const other = fresh(); applyClimate(other, track, 'night');
    expect(G.weather.plan.keys).toEqual([{ t: 0, climate: 'night' }]);
  });
});

describe('a race under a climate', () => {
  beforeEach(() => { resetMachine('tracks'); G.charIdx = 0; G.trackIdx = 0; G.layout = null; });

  // The layout draws the climate from the track's list with the race seed (DEC-049): the first seed that lands on `id`.
  const seedFor = id => { for (let s = 0; s < 4096; s++) if (chooseLayout(TRACKS[0], s).climate === id) return s; throw new Error('no seed for ' + id); };

  it('is lit by the climate\'s three lights and nothing else, lamps registered by the decor', () => {
    startRace({ seed: seedFor('golden') });
    expect(lightsOf(G.scene)).toEqual(['HemisphereLight', 'AmbientLight', 'DirectionalLight']);
    expect(G.climate.id).toBe('golden');
    expect(G.layout.climate).toBe('golden');
    expect(G.lamps.length).toBeGreaterThan(20);
    expect(named(G.scene, 'sky')).toHaveLength(1);
    expect(named(G.scene, 'lampGlow')).toHaveLength(0);
    expect(G.karts.every(k => !k.mesh.userData.headlights)).toBe(true);
  });

  it('at night lights the lamps and gives every kart a headlight cone that follows it', () => {
    startRace({ seed: seedFor('night') });
    expect(G.climate.id).toBe('night');
    expect(lightsOf(G.scene)).toEqual(['HemisphereLight', 'AmbientLight', 'DirectionalLight']);
    expect(named(G.scene, 'lampGlow')).toHaveLength(1);
    expect(named(G.scene, 'headlights')).toHaveLength(G.karts.length);
    for (const k of G.karts) { expect(k.mesh.userData.headlights.parent).toBe(G.scene); expect(k.mesh.children).not.toContain(k.mesh.userData.headlights); }
    for (let n = 0; n < 5 * 60; n++) simStep(1 / 60);
    for (const k of G.karts) { const c = k.mesh.userData.headlights; expect(c.position.x).toBeCloseTo(k.mesh.position.x, 5); expect(c.rotation.y).toBeCloseTo(k.mesh.rotation.y, 5); }
  });
});
