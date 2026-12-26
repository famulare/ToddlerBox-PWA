// SHELL and CACHE are generated from the exact files packaged for this release.
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Reuse verified assets from an older installation. A small UI change
      // should not download the entire offline music and reading collections.
      const files = Object.entries(SHELL).values();
      async function matches(response, expected) {
        if (!response?.ok) return false;
        const digest = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
        return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("") === expected;
      }
      async function copyFiles() {
        for (const [path, expected] of files) {
          let response = await caches.match(path);
          if (!(await matches(response, expected))) {
            response = await fetch(path, {cache:"reload", redirect:"error"});
            if (!(await matches(response, expected))) throw Error("Incomplete offline release: " + path);
          }
          await cache.put(path, response);
        }
      }
      await Promise.all(Array.from({length: 6}, copyFiles));

    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("toddlerbox-") && name !== CACHE)
          await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    !(url.pathname in SHELL)
  )
    return;
  event.respondWith(
    caches
      .open(CACHE)
      .then(
        async (cache) => (await cache.match(url.pathname)) ?? fetch(request),
      ),
  );
});

self.addEventListener("message", event => {
  if (event.data === "skipWaiting") event.waitUntil(self.skipWaiting());
  // Never promote a release underneath a second open child session. Closing
  // another tab or coming Home again gives the waiting release another chance.
  if (event.data === "activateAtHome") event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const otherChild = windows.some(client => client.id !== event.source?.id && new URL(client.url).pathname === "/");
    if (otherChild) event.ports[0]?.postMessage("deferred");
    else await self.skipWaiting();
  })());
  if (event.data === "release") event.ports[0]?.postMessage(CACHE);
});
