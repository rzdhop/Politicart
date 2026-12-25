// Politikart's service worker, switched off. A build made with
// POLITIKART_SW=off (scripts/service-worker.mjs) ships this as dist/sw.js: a
// browser that kept the real worker fetches it at its next visit, and this
// one takes over at once, deletes the caches and removes the registration.
// It handles no request: every fetch goes to the network, as before the
// worker existed. The page of such a build registers nothing (src/update.js).
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('pk-')) await caches.delete(key);
    await self.registration.unregister();
  })());
});
