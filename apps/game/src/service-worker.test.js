// The build's service worker: what scripts/service-worker.mjs writes, and
// what scripts/sw/worker.js answers, run here against a fake Cache Storage.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { buildManifest, precached, serviceWorkerSource, swOff } from '../scripts/service-worker.mjs';

const dir = mkdtempSync(join(tmpdir(), 'pk-sw-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, 'assets'));
const FILES = ['index.html', 'favicon.svg', 'assets/index-AAAAAAAA.js', 'assets/index-AAAAAAAA.js.br', 'assets/index-AAAAAAAA.js.map', 'assets/index-BBBBBBBB.css',
  'assets/engine-race-CCCCCCCC.js', 'assets/decor-elysee-DDDDDDDD.js', 'assets/screens-admin-EEEEEEEE.js', 'assets/AdminScreen-FFFFFFFF.js',
  'assets/nunito-core-GGGGGGGG.woff2', 'assets/nunito-latin-HHHHHHHH.woff2', 'assets/lilita-one-latin-ext-IIIIIIII.woff2'];
for (const f of FILES) writeFileSync(join(dir, f), f);

/** Run a worker's source with fake globals; returns what a test needs to drive it. */
function boot(source, { origin = 'https://game.test', path = '/sw.js', stored = {} } = {}) {
  const listeners = {}, store = new Map(Object.entries(stored).map(([k, v]) => [k, new Map(Object.entries(v))]));
  const key = r => (typeof r === 'string' ? r : r.url);
  const cacheOf = name => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      addAll: async reqs => { for (const r of reqs) { const a = await fetch(r); if (!a.ok) throw new Error('addAll ' + key(r)); m.set(key(r), a); } },
      match: async (r, opts = {}) => m.get(opts.ignoreSearch ? key(r).split('?')[0] : key(r)),
      put: async (r, a) => { m.set(key(r), a); },
    };
  };
  const caches = { open: async n => cacheOf(n), keys: async () => [...store.keys()], delete: async n => store.delete(n) };
  const fetched = [];
  const fetch = vi.fn(async r => { fetched.push(key(r)); return { ok: !key(r).includes('missing'), type: 'basic', from: 'network', url: key(r), clone() { return { ...this, cloned: true }; } }; });
  const self = {
    location: { href: origin + path, origin },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: vi.fn(), registration: { update: vi.fn(async () => {}), unregister: vi.fn(async () => true) },
  };
  new Function('self', 'caches', 'fetch', source)(self, caches, fetch);
  /** Dispatch an event; resolves to what it answered with (undefined: left to the network) once its work is done. */
  const dispatch = async (type, init = {}) => {
    const waits = []; let answer;
    listeners[type]?.({ ...init, waitUntil: p => waits.push(p), respondWith: p => { answer = p; } });
    const a = await answer; await Promise.all(waits);
    return a;
  };
  const get = (url, mode = 'cors', method = 'GET') => dispatch('fetch', { request: { url: new URL(url, origin + path).href, mode, method } });
  return { self, store, fetched, dispatch, get, listeners };
}

describe('the build\'s service worker', () => {
  it('keeps the page and the hashed files a player needs, and no more', () => {
    const { version, files } = buildManifest(dir);
    expect(files).toEqual(['./', './assets/decor-elysee-DDDDDDDD.js', './assets/engine-race-CCCCCCCC.js', './assets/index-AAAAAAAA.js', './assets/index-BBBBBBBB.css', './assets/nunito-core-GGGGGGGG.woff2']);
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(precached('sw.js')).toBe(false);
    // a new page, or a new file name, is a new version (and so a new sw.js for the browser to find)
    writeFileSync(join(dir, 'index.html'), 'changed');
    const v2 = buildManifest(dir).version;
    expect(v2).not.toBe(version);
    writeFileSync(join(dir, 'assets/index-ZZZZZZZZ.js'), '');
    expect(buildManifest(dir).version).not.toBe(v2);
    rmSync(join(dir, 'assets/index-ZZZZZZZZ.js'));
  });

  it('installs the whole build under its version, waits, and takes over only when told', async () => {
    const { version, files } = buildManifest(dir);
    const w = boot(serviceWorkerSource(dir), { stored: { 'pk-old': { 'https://game.test/': 'old' }, 'someone-else': {} } });
    await w.dispatch('install');
    expect([...w.store.get('pk-' + version).keys()]).toEqual(files.map(f => new URL(f, 'https://game.test/').href));
    expect(w.self.skipWaiting).not.toHaveBeenCalled();
    expect(w.store.has('pk-old')).toBe(true);                    // the page that is open keeps its build
    await w.dispatch('message', { data: { type: 'hello' } });
    expect(w.self.skipWaiting).not.toHaveBeenCalled();
    await w.dispatch('message', { data: { type: 'activate' } });
    expect(w.self.skipWaiting).toHaveBeenCalledTimes(1);
    await w.dispatch('activate');
    expect([...w.store.keys()].sort()).toEqual(['pk-' + version, 'someone-else']);
  });

  it('fails its install when a file is missing, so a half build is never served', async () => {
    writeFileSync(join(dir, 'assets/missing-KKKKKKKK.js'), '');
    const w = boot(serviceWorkerSource(dir));
    await expect(w.dispatch('install')).rejects.toThrow(/addAll/);
    rmSync(join(dir, 'assets/missing-KKKKKKKK.js'));
  });

  it('answers the page from the cache and asks for a newer build behind it', async () => {
    const w = boot(serviceWorkerSource(dir));
    await w.dispatch('install'); w.fetched.length = 0;
    for (const url of ['./', './index.html', './?room=ABCD']) expect((await w.get(url, 'navigate')).url, url).toBe('https://game.test/');
    expect(w.fetched).toEqual([]);
    expect(w.self.registration.update).toHaveBeenCalledTimes(3);
  });

  it('answers an asset from the cache, another from the network and keeps it', async () => {
    const w = boot(serviceWorkerSource(dir));
    await w.dispatch('install'); w.fetched.length = 0;
    expect((await w.get('./assets/index-AAAAAAAA.js')).from).toBe('network');   // the fake's install answer, served back from the cache:
    expect(w.fetched).toEqual([]);                                              // no request went out
    const admin = 'https://game.test/assets/screens-admin-EEEEEEEE.js';
    expect((await w.get(admin)).url).toBe(admin);
    expect(w.fetched).toEqual([admin]);
    await Promise.resolve(); await Promise.resolve();
    await w.get(admin);
    expect(w.fetched).toEqual([admin]);                                         // kept
    expect((await w.get('./assets/missing-LLLLLLLL.js')).ok).toBe(false);       // a refusal is passed on, not kept
    expect((await w.get('./assets/missing-LLLLLLLL.js')).ok).toBe(false);
    expect(w.fetched.filter(u => u.includes('missing'))).toHaveLength(2);
  });

  it('leaves the game server, the socket, other origins and writes to the network', async () => {
    const w = boot(serviceWorkerSource(dir));
    await w.dispatch('install'); w.fetched.length = 0;
    for (const [url, mode, method] of [['./api/kr'], ['./api/roster'], ['./ws'], ['./api/login', 'cors', 'POST'], ['./assets/index-AAAAAAAA.js', 'cors', 'POST'],
      ['https://elsewhere.test/assets/x.js'], ['./favicon.svg'], ['./sw.js'], ['./api/kr', 'navigate'], ['./other/page', 'navigate']]) {
      expect(await w.get(url, mode, method), url).toBeUndefined();
    }
    expect(w.fetched).toEqual([]);
  });

  it('falls back to the network when the browser emptied its cache', async () => {
    const w = boot(serviceWorkerSource(dir));                                   // never installed here: the cache is empty
    expect((await w.get('./', 'navigate')).from).toBe('network');
    expect((await w.get('./assets/index-AAAAAAAA.js')).from).toBe('network');
    expect(w.self.registration.update).not.toHaveBeenCalled();
  });

  it('works under a sub-path (the static host)', async () => {
    const w = boot(serviceWorkerSource(dir), { path: '/Politicart/sw.js' });
    await w.dispatch('install'); w.fetched.length = 0;
    expect((await w.get('https://game.test/Politicart/', 'navigate')).url).toBe('https://game.test/Politicart/');
    expect(await w.get('https://game.test/', 'navigate')).toBeUndefined();
    expect(await w.get('https://game.test/Politicart/api/kr')).toBeUndefined();
    expect(w.fetched).toEqual([]);
  });

  it('the kill switch deletes the caches, unregisters and handles no request', async () => {
    expect(swOff({ POLITIKART_SW: 'off' })).toBe(true);
    expect(swOff({})).toBe(false);
    expect(swOff({ POLITIKART_SW: 'on' })).toBe(false);
    const source = serviceWorkerSource(dir, { off: true });
    expect(source).toBe(readFileSync(new URL('../scripts/sw/kill.js', import.meta.url), 'utf8'));
    const w = boot(source, { stored: { 'pk-abc': {}, 'pk-def': {}, 'someone-else': {} } });
    await w.dispatch('install');
    expect(w.self.skipWaiting).toHaveBeenCalled();
    await w.dispatch('activate');
    expect([...w.store.keys()]).toEqual(['someone-else']);
    expect(w.self.registration.unregister).toHaveBeenCalledTimes(1);
    expect(w.listeners.fetch).toBeUndefined();
  });
});
