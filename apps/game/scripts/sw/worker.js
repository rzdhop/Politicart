// Politikart's service worker. scripts/service-worker.mjs writes it to
// dist/sw.js at build time, with one line ahead of this text:
//   const BUILD = { version, files };
// `files` are the build's files to keep (paths relative to the page), `version`
// a digest of their names and of the page's bytes, so any new build is a new
// sw.js, which is how a browser learns there is one.
//
// What it does
//   - at install, copies the build into a cache named after the version: the
//     page and its hashed scripts, styles and fonts, as one consistent set;
//   - answers the page's navigation from that cache at once (a sleeping host
//     cannot hold the title back; offline, the solo game opens), and asks for
//     a newer worker behind it: the page is revalidated as a whole build, not
//     as a lone index.html that would point at files this cache does not hold;
//   - answers /assets/ from the cache, from the network otherwise (and keeps
//     what it fetched: the admin's chunks, the full fonts);
//   - touches nothing else: /api/, the /ws socket, another origin, anything
//     that is not a GET go to the network as if no worker existed.
//
// Updates. A new worker installs beside this one and WAITS: the page that is
// open keeps the build it started with, lazy chunks included. The page tells
// the waiting worker to take over ({ type: 'activate' }) when its player is
// on the title, never in a race (src/update.js), and reloads once when it
// has. Left alone, the new worker takes over when the last tab closes.
//
// Every answer falls back to the network: a cache the browser emptied (Safari
// drops a site's storage after seven days without a visit) is a normal load.
/* global BUILD */
const PREFIX = 'pk-';
const CACHE = PREFIX + BUILD.version;
/** Where the page lives: the worker's own directory (/, or /Politicart/ on the static host). */
const SCOPE = new URL('./', self.location.href).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // The hashed files come from the HTTP cache when the page just loaded them; the page itself is asked afresh.
    await cache.addAll(BUILD.files.map(f => new Request(new URL(f, SCOPE).href, f === './' ? { cache: 'no-cache' } : {})));
  })());
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'activate') self.skipWaiting();
});

self.addEventListener('activate', event => {
  // the builds before this one
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
  })());
});

/** The cached answer for `url`, whatever encoding the first request asked for. */
const cached = async url => (await caches.open(CACHE)).match(url, { ignoreVary: true, ignoreSearch: url === SCOPE });

async function page(event) {
  const hit = await cached(SCOPE).catch(() => undefined);
  if (!hit) return fetch(event.request);
  event.waitUntil(self.registration.update().catch(() => {}));   // is there a newer build?
  return hit;
}

async function asset(request) {
  const hit = await cached(request.url).catch(() => undefined);
  if (hit) return hit;
  const answer = await fetch(request);
  if (answer.ok && answer.type === 'basic') {
    const copy = answer.clone();
    caches.open(CACHE).then(cache => cache.put(request.url, copy)).catch(() => {});
  }
  return answer;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(SCOPE)) return;
  const path = request.url.slice(SCOPE.length).split(/[?#]/)[0];
  if (path.startsWith('api/') || path === 'ws') return;            // the game server: never cached, never delayed
  if (request.mode === 'navigate') { if (path === '' || path === 'index.html') event.respondWith(page(event)); return; }
  if (path.startsWith('assets/')) event.respondWith(asset(request));
});
