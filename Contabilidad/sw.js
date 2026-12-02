const CACHE = "lev-contabilidad-shell-20261202-v2";
const files = [
  "./",
  "./index.html",
  "./app.css",
  "./app.js",
  "./ats.js",
  "./fiscal.js",
  "./sign.js",
  "./vendor/fiscal-crypto.js",
  "./portfolio.js",
  "./views.js",
  "./presentation.js",
  "./forms.js",
  "./engine.js",
  "./client.js",
  "./endpoint.js",
  "./offline.js",
  "./adjustments-ui.js",
  "./pos.js",
  "./sri-export.js",
  "./sri-import.js",
  "./manifest.webmanifest",
  "./assets/contabilidad.png",
  "./assets/contabilidad-192.png",
  "../assets/site/school-emblem.webp",
  "../assets/site/fonts/Poppins-Regular.ttf",
  "../assets/site/fonts/Poppins-SemiBold.ttf",
];
const assets = new Set(files.map((path) => new URL(path, self.registration.scope).href));
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(
        files.map((path) => new Request(new URL(path, self.registration.scope), { cache: "reload" })),
      );
      await self.skipWaiting();
    })(),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith("lev-contabilidad-shell-") && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  url.hash = "";
  if (event.request.mode === "navigate") url.search = "";
  if (!assets.has(url.href)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(url.href);
      if (cached) return cached;
      return fetch(event.request);
    })(),
  );
});
