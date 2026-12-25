/* The service worker of the built app. `vite.config.ts` fills in the list of files and a name that changes with them.
 *
 * It keeps the app itself, so that it opens without a connection. The figures are not its business: those belong to a
 * person, and `lib/kept-data.ts` keeps and removes them. */
const CACHE = "__CACHE__";
const FILES = ["__FILES__"];
const START = "/index.html";

self.addEventListener("install", (event) => {
  // Past the browser's own cache, so that the list and the files belong together.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  // Runs once no tab uses the previous version any more, so nobody misses its files.
  event.waitUntil(
    caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith("petakeu-app-") && name !== CACHE).map((name) => caches.delete(name))))
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin || /^\/(api|healthz|print)(\/|$)/.test(pathname)) return;
  if (request.mode === "navigate") {
    // The newest version when there is a connection.
    event.respondWith(fetch(request).catch(() => caches.match(START, { cacheName: CACHE })));
    return;
  }
  if (FILES.includes(pathname)) event.respondWith(caches.match(pathname, { cacheName: CACHE }).then((kept) => kept ?? fetch(request)));
});
