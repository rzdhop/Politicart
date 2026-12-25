// The page's side of updates (update.js), with a fake navigator.serviceWorker:
// a new build is moved to on the title only, once, and never by the first
// worker a browser installs.
import { describe, expect, it, vi } from 'vitest';

import { createUpdater } from './update.js';

/** A minimal event target. */
function target(extra = {}) {
  const listeners = {};
  return { ...extra, addEventListener(type, fn) { (listeners[type] ||= []).push(fn); }, fire(type) { for (const fn of listeners[type] || []) fn(); } };
}
/** A fake container and its registration; `controlled`: a worker already controls the page. */
function fake({ controlled = true, waiting = null } = {}) {
  const registration = target({ waiting, installing: null, update: vi.fn(() => Promise.resolve()) });
  const container = target({ controller: controlled ? {} : null, register: vi.fn(() => Promise.resolve(registration)) });
  return { container, registration };
}
const worker = () => target({ state: 'installing', postMessage: vi.fn() });
function storage() { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; }

describe('the updater', () => {
  it('registers the worker, and nothing in a build without one', async () => {
    const { container } = fake();
    const reload = vi.fn();
    await createUpdater({ container, url: './sw.js', isSafe: () => true, reload }).start();
    expect(container.register).toHaveBeenCalledWith('./sw.js');
    const off = fake();
    expect(await createUpdater({ container: off.container, url: null, isSafe: () => true, reload }).start()).toBeNull();
    expect(off.container.register).not.toHaveBeenCalled();
    expect(await createUpdater({ container: null, url: './sw.js', isSafe: () => true, reload }).start()).toBeNull();
    // a browser that refuses the registration, or answers nothing (workers blocked): no worker, no error
    for (const register of [() => Promise.reject(new Error('refused')), () => Promise.resolve(undefined), () => { throw new Error('insecure'); }]) {
      expect(await createUpdater({ container: target({ controller: null, register }), url: './sw.js', isSafe: () => true, reload }).start()).toBeNull();
    }
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload when the first worker ever takes the page', async () => {
    const { container } = fake({ controlled: false });
    const reload = vi.fn();
    await createUpdater({ container, url: './sw.js', isSafe: () => true, reload }).start();
    container.fire('controllerchange');
    expect(reload).not.toHaveBeenCalled();
  });

  it('tells a waiting worker to take over on the title, and reloads once when it has', async () => {
    const { container, registration } = fake();
    const reload = vi.fn();
    const up = createUpdater({ container, url: './sw.js', isSafe: () => true, reload });
    await up.start();
    const next = worker();
    registration.installing = next; registration.fire('updatefound');
    expect(next.postMessage).not.toHaveBeenCalled();           // still installing
    next.state = 'installed'; registration.waiting = next; registration.installing = null; next.fire('statechange');
    expect(next.postMessage).toHaveBeenCalledWith({ type: 'activate' });
    expect(reload).not.toHaveBeenCalled();                     // not before it has taken over
    container.fire('controllerchange');
    container.fire('controllerchange'); up.settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves a race alone: the new worker waits until the player is back on the title', async () => {
    const next = worker(); next.state = 'installed';
    const { container, registration } = fake({ waiting: next });
    let state = 'race';
    const reload = vi.fn();
    const up = createUpdater({ container, url: './sw.js', isSafe: () => state === 'title', reload });
    await up.start();
    up.settle();
    expect(next.postMessage).not.toHaveBeenCalled();
    // another tab let the worker in: this one still finishes its race
    container.fire('controllerchange');
    expect(reload).not.toHaveBeenCalled();
    state = 'results'; up.settle();
    expect(reload).not.toHaveBeenCalled();
    state = 'title'; up.settle();
    expect(reload).toHaveBeenCalledTimes(1);
    void registration;
  });

  it('a worker found waiting at the start is let in at once on the title', async () => {
    const next = worker(); next.state = 'installed';
    const { container } = fake({ waiting: next });
    await createUpdater({ container, url: './sw.js', isSafe: () => true, reload: vi.fn() }).start();
    expect(next.postMessage).toHaveBeenCalledWith({ type: 'activate' });
  });

  it('asks the worker for a new build when the server speaks another protocol, and does not reload by itself', async () => {
    const { container, registration } = fake();
    const reload = vi.fn();
    const up = createUpdater({ container, url: './sw.js', isSafe: () => true, reload });
    await up.start();
    up.serverProtocol(3, 3);
    expect(registration.update).not.toHaveBeenCalled();
    up.serverProtocol(0, 3);                                    // a server that gave none
    expect(registration.update).not.toHaveBeenCalled();
    up.serverProtocol(4, 3);
    expect(registration.update).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();                      // only a worker that took over reloads
  });

  it('without a worker, reloads once per tab session, on the title, with the network there', () => {
    const store = storage(), reload = vi.fn();
    let state = 'race', online = false;
    const up = createUpdater({ container: null, url: null, isSafe: () => state === 'title', reload, online: () => online, storage: store });
    up.serverProtocol(4, 3);
    expect(reload).not.toHaveBeenCalled();                      // in a race
    state = 'title'; up.settle();
    expect(reload).not.toHaveBeenCalled();                      // offline: a reload would lose the page
    online = true; up.settle(); up.settle();
    expect(reload).toHaveBeenCalledTimes(1);
    // the reloaded page, same tab: the server still disagrees (it is the older one): no second reload
    const again = vi.fn();
    const up2 = createUpdater({ container: null, url: null, isSafe: () => true, reload: again, storage: store });
    up2.outdated();
    expect(again).not.toHaveBeenCalled();
  });
});
