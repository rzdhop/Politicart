// The page's side of the service worker (scripts/sw/worker.js) and of
// updates in general: register the worker, notice a newer build, and move to
// it at a moment that costs the player nothing.
//
// A newer build shows in three ways:
//   - a new worker has installed and waits (the browser checks sw.js at each
//     visit; the worker asks again whenever it serves the page);
//   - the game server says it speaks another protocol than this page
//     (engine/net.js PROTOCOL against /api/kr): the page is older than the
//     server, so the worker is asked to look for a new build now;
//   - a chunk of this build is gone from the host (Vite's `vite:preloadError`).
//
// The move is always the same and happens at most once per page: when the
// player is on the title (`isSafe`), never in a race, a lobby or a form, the
// waiting worker is told to take over, and the page reloads when it has. With
// no worker (an older browser, the kill switch, private browsing) a protocol
// mismatch or a lost chunk reloads the page once per tab session instead,
// and only while the network is there: a reload offline would lose the page.
//
// Nothing here runs at import; start() is called by game.js. Every
// dependency can be handed in, which is how the tests drive it.

/** Session-storage key of the one reload a tab may make without a worker. */
const ONCE = 'pk-reloaded';

/**
 * @param {object} deps
 * @param {{ register: Function, controller: unknown, addEventListener: Function } | null | undefined} deps.container  navigator.serviceWorker, if any
 * @param {string | null} deps.url        the worker's URL, or null when this build has none (dev, the kill switch)
 * @param {() => boolean} deps.isSafe     whether a reload would cost the player nothing right now
 * @param {() => void} deps.reload        reload the page
 * @param {() => boolean} [deps.online]   whether the network is there
 * @param {{ getItem: Function, setItem: Function } | null} [deps.storage]  the tab's session storage
 */
export function createUpdater({ container, url, isSafe, reload, online = () => true, storage = null }) {
  /** @type {any} */
  let registration = null;
  let hadController = false, takeover = false, stale = false, reloaded = false;

  const once = () => { try { if (storage?.getItem(ONCE)) return false; storage?.setItem(ONCE, '1'); } catch { /* storage refused: the in-page flag is the guard */ } return true; };
  function go() { if (reloaded) return; reloaded = true; reload(); }

  /** Do what can be done now: called at start, on each screen change and when a worker changes state. */
  function settle() {
    if (reloaded || !isSafe()) return;
    if (takeover) { go(); return; }                                        // the new worker has taken over: show its build
    if (registration?.waiting && hadController) { registration.waiting.postMessage({ type: 'activate' }); return; }   // controllerchange follows
    if (stale && !registration && online() && once()) go();                // no worker to bring the new build: ask the host again, once
  }

  function watch(reg) {
    registration = reg;
    const installed = worker => worker?.addEventListener('statechange', () => { if (worker.state === 'installed') settle(); });
    installed(reg.installing);
    reg.addEventListener('updatefound', () => installed(reg.installing));
    settle();
  }

  return {
    /** Register the worker (a build without one registers nothing) and listen for its successors. Resolves when registered, or to null. */
    start() {
      if (!container || !url) return Promise.resolve(null);
      hadController = !!container.controller;
      // A worker took over a page that already had one: a new build (the first worker ever does not claim the page).
      container.addEventListener('controllerchange', () => { if (hadController) { takeover = true; settle(); } });
      // (a browser may refuse, or resolve to nothing where workers are blocked: no worker then)
      return Promise.resolve().then(() => container.register(url)).then(reg => { if (!reg) return null; watch(reg); return reg; }, () => null);
    },
    settle,
    /** This page is older than what the host serves: look for the new build now. */
    outdated() {
      stale = true;
      if (registration) registration.update().catch(() => {}); else settle();
    },
    /** The game server answered with protocol `server`; this page speaks `client`. */
    serverProtocol(server, client) { if (server && server !== client) this.outdated(); },
  };
}

/** How long after the page's load a first visit registers the worker, ms. */
const FIRST_INSTALL_DELAY = 4000;

/** @type {ReturnType<typeof createUpdater> | null} */
let updater = null;

/**
 * Start watching for updates in the browser (game.js). `isSafe` is the
 * game's own idea of a quiet moment. The worker is registered once the page
 * has loaded, so its downloads never compete with the title's.
 */
export function startUpdates(isSafe) {
  if (updater || typeof window === 'undefined') return updater;
  const container = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
  let storage = null; try { storage = window.sessionStorage; } catch { /* refused */ }
  updater = createUpdater({
    container, isSafe, storage,
    url: import.meta.env.PROD && !import.meta.env.VITE_SW_OFF ? './sw.js' : null,
    reload: () => window.location.reload(),
    online: () => navigator.onLine !== false,
  });
  const up = updater;
  // A browser that has the worker registers at once (nothing is downloaded: it only listens for a newer one). A first
  // visit waits a few seconds more: the worker's install downloads the chunks this page has not asked for yet, and
  // the race engine, fetched behind the title, goes first.
  const begin = () => { if (container?.controller) void up.start(); else setTimeout(() => { void up.start(); }, FIRST_INSTALL_DELAY); };
  if (document.readyState === 'complete') begin(); else window.addEventListener('load', begin, { once: true });
  // A lazy chunk of this build is gone from the host: a newer build replaced it.
  window.addEventListener('vite:preloadError', () => up.outdated());
  return updater;
}

/** A screen changed: a pending update may go ahead now (game.js). */
export function settleUpdates() { updater?.settle(); }
/** The game server's protocol, from /api/kr (ui/store.ts), against this page's. */
export function noteServerProtocol(server, client) { updater?.serverProtocol(server, client); }
