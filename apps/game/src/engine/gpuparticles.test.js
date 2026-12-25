// The GPU particles (gpuparticles.js), in node: nothing is built headless,
// every kind builds finite attributes and a bounding sphere that holds its
// instances, an emitter's dispose frees its geometry and material once (the
// atlas is shared and freed apart), a one-shot waits for start(), and the
// clock is one uniform object shared by every material.
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CLOUDS, createEmitter, createEmitterRaw, disposeParticleAtlas, PARTICLE_KINDS, particleAtlas, particleRng, particlesLive, particleTime, setParticlesHeadless, SPRITES, updateParticles } from './gpuparticles.js';

const SPOTS = [{ x: 10, y: 2, z: -30, r: 4, h: 6 }, { x: -40, y: 0, z: 80, r: 3, h: 4, w: 2 }, { x: 120, y: 5, z: 15 }];
const ATTRS = ['aOrigin', 'aVel', 'aColor', 'aSeed', 'aParams'];

beforeEach(() => setParticlesHeadless(false));
afterEach(() => { setParticlesHeadless(true); disposeParticleAtlas(); });

describe('headless', () => {
  it('builds no emitter: node has no document, and the module is off until a test switches it on', () => {
    setParticlesHeadless(typeof document === 'undefined');
    expect(particlesLive()).toBe(false);
    for (const kind of PARTICLE_KINDS) expect(createEmitter({ kind, count: 100, spots: SPOTS })).toBeNull();
    expect(createEmitterRaw({ count: 10, fill() {} })).toBeNull();
  });
});

describe('createEmitter', () => {
  it('builds every kind as one instanced quad with finite attributes', () => {
    expect(PARTICLE_KINDS.length).toBeGreaterThanOrEqual(15);
    for (const kind of PARTICLE_KINDS) {
      const e = createEmitter({ kind, count: 257, spots: SPOTS, seed: 3 });
      expect(e, kind).toBeTruthy(); expect(e.isMesh).toBe(true);
      const g = e.geometry;
      expect(g.isInstancedBufferGeometry).toBe(true); expect(g.instanceCount).toBe(257);
      expect(g.getAttribute('position').count).toBe(4); expect(g.index.count).toBe(6);
      for (const name of ATTRS) {
        const a = g.getAttribute(name); expect(a.isInstancedBufferAttribute).toBe(true); expect(a.count).toBe(257);
        for (let i = 0; i < a.array.length; i++) if (!Number.isFinite(a.array[i])) throw new Error(kind + ': ' + name + '[' + i + '] is ' + a.array[i]);
      }
      const p = g.getAttribute('aParams');
      for (let i = 0; i < p.count; i++) { expect(p.getX(i)).toBeGreaterThan(0); expect(p.getY(i)).not.toBe(0);   // a life or a rate (an orbit turns either way): the shader divides by it
        expect(Number.isInteger(p.getZ(i)) && p.getZ(i) >= 0 && p.getZ(i) < 16).toBe(true); }
      expect(e.material.depthWrite).toBe(false); expect(e.material.fog).toBe(true); expect(e.material.transparent).toBe(true);
      expect(e.userData.particles).toMatchObject({ kind, count: 257 });
      e.dispose();
    }
  });

  it('bounds an anchored emitter by a finite sphere that holds every origin, and never culls a camera cloud', () => {
    for (const kind of PARTICLE_KINDS) {
      const e = createEmitter({ kind, count: 120, spots: SPOTS }), s = e.geometry.boundingSphere;
      if (CLOUDS.includes(kind)) { expect(e.frustumCulled, kind).toBe(false); expect(e.userData.reach.top).toBe(Infinity); }
      else {
        expect(e.frustumCulled, kind).toBe(true); expect(Number.isFinite(s.radius) && s.radius > 0, kind).toBe(true);
        const o = e.geometry.getAttribute('aOrigin'), v = new THREE.Vector3();
        if (!e.userData.particles.oneShot) for (let i = 0; i < o.count; i++) expect(s.center.distanceTo(v.fromBufferAttribute(o, i)), kind).toBeLessThanOrEqual(s.radius + 1e-3);
        expect(e.userData.reach).toMatchObject({ x: s.center.x, z: s.center.z, r: s.radius });
      }
      e.dispose();
    }
  });

  it('is deterministic for a seed, and does not draw from Math.random', () => {
    const real = Math.random; Math.random = () => { if (new Error().stack.includes('generateUUID')) return real(); throw new Error('Math.random called'); };   // three's uuids keep their own
    try {
      const a = createEmitter({ kind: 'confetti', count: 64, spots: SPOTS, seed: 5 }), b = createEmitter({ kind: 'confetti', count: 64, spots: SPOTS, seed: 5 }), c = createEmitter({ kind: 'confetti', count: 64, spots: SPOTS, seed: 6 });
      expect([...a.geometry.getAttribute('aOrigin').array]).toEqual([...b.geometry.getAttribute('aOrigin').array]);
      expect([...a.geometry.getAttribute('aOrigin').array]).not.toEqual([...c.geometry.getAttribute('aOrigin').array]);
      for (const e of [a, b, c]) e.dispose();
    } finally { Math.random = real; }
    const r = particleRng(1); for (let i = 0; i < 100; i++) { const v = r(); expect(v >= 0 && v < 1).toBe(true); }
  });

  it('returns null for a count of 0 or an anchored kind without spots, and throws on an unknown kind', () => {
    expect(createEmitter({ kind: 'confetti', count: 0, spots: SPOTS })).toBeNull();
    expect(createEmitter({ kind: 'fountain', count: 50, spots: [] })).toBeNull();
    expect(createEmitter({ kind: 'gulls', count: 50 })).toBeNull();
    expect(createEmitter({ kind: 'rain', count: 50 })).toBeTruthy();
    expect(() => createEmitter({ kind: 'nope', count: 1 })).toThrow();
  });

  it('blends additively or by alpha per system, both premultiplied', () => {
    const add = createEmitter({ kind: 'fireflies', count: 10 }), alpha = createEmitter({ kind: 'leaves', count: 10 }), forced = createEmitter({ kind: 'leaves', count: 10, blend: 'additive' });
    expect(add.userData.particles.blend).toBe('additive'); expect(alpha.userData.particles.blend).toBe('alpha'); expect(forced.userData.particles.blend).toBe('additive');
    for (const e of [add, alpha, forced]) { expect(e.material.premultipliedAlpha).toBe(true); e.dispose(); }
  });
});

describe('the clock', () => {
  it('is one uniform object shared by every material: updateParticles writes a single number', () => {
    const a = createEmitter({ kind: 'steam', count: 10, spots: SPOTS }), b = createEmitter({ kind: 'rain', count: 10 });
    expect(a.material.uniforms.uTime).toBe(b.material.uniforms.uTime);
    updateParticles(12.5); expect(a.material.uniforms.uTime.value).toBe(12.5); expect(particleTime()).toBe(12.5);
    const before = [...a.geometry.getAttribute('aOrigin').array], version = a.geometry.getAttribute('aOrigin').version;
    updateParticles(99); expect([...a.geometry.getAttribute('aOrigin').array]).toEqual(before); expect(a.geometry.getAttribute('aOrigin').version).toBe(version);
    a.dispose(); b.dispose(); updateParticles(0);
  });

  it('keeps a one-shot hidden until start(time)', () => {
    for (const kind of ['cannon', 'fireworks']) {
      const e = createEmitter({ kind, count: 90, spots: SPOTS });
      expect(e.userData.particles.oneShot).toBe(true); expect(e.visible).toBe(false); expect(e.material.uniforms.uStart.value).toBe(Infinity);
      updateParticles(4); e.start(); expect(e.visible).toBe(true); expect(e.material.uniforms.uStart.value).toBe(4);
      e.start(7); expect(e.material.uniforms.uStart.value).toBe(7);
      e.dispose();
    }
    updateParticles(0);
  });
});

describe('dispose', () => {
  it('frees the geometry and the material once, leaves the scene, and keeps the shared atlas', () => {
    const scene = new THREE.Scene(), e = createEmitter({ kind: 'spray', count: 40, spots: SPOTS }), other = createEmitter({ kind: 'mist', count: 10, spots: SPOTS });
    scene.add(e);
    let geo = 0, mat = 0, tex = 0;
    e.geometry.addEventListener('dispose', () => geo++); e.material.addEventListener('dispose', () => mat++); particleAtlas().addEventListener('dispose', () => tex++);
    expect(e.material.uniforms.uMap.value).toBe(particleAtlas()); expect(other.material.uniforms.uMap.value).toBe(particleAtlas());
    e.dispose(); e.dispose();
    expect(geo).toBe(1); expect(mat).toBe(1); expect(tex).toBe(0); expect(e.parent).toBeNull(); expect(scene.children).toHaveLength(0);
    other.dispose();
  });

  it('frees the atlas with disposeParticleAtlas, and draws a new one for the next emitter', () => {
    const first = particleAtlas(); let tex = 0; first.addEventListener('dispose', () => tex++);
    expect(particleAtlas()).toBe(first); expect(first.name).toBe('particles:atlas');
    disposeParticleAtlas(); expect(tex).toBe(1);
    disposeParticleAtlas(); expect(tex).toBe(1);
    expect(particleAtlas()).not.toBe(first);
    expect(Object.values(SPRITES).sort((a, b) => a - b)).toEqual([...Array(16).keys()]);
  });
});
