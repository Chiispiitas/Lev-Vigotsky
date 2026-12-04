const CACHE = "lev-contabilidad-shell-veronica-v11";
const files = [
  "./",
  "./index.html",
  "./app.css",
  "./documents.css",
  "./documents.js",
  "./logo.js",
  "./commerce.js",
  "./tesoreria.js",
  "./migration.js",
  "./guides.js",
  "./vendor/xlsx.full.min.js",
  "./workbook-import.js",
  "./report-export.js",
  "./app.js",
  "./amount-arrows.js",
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
  "./assets/finance.svg",
  "./assets/login-student.png",
  "./assets/login-teacher.png",
  "./assets/veronica-wordmark.woff2",
  "./assets/ueplv-owl.png",
  "./assets/veronica-192.png",
  "./assets/veronica-512.png",
  "./assets/nav/home.png",
  "./assets/nav/sale.png",
  "./assets/nav/purchase.png",
  "./assets/nav/inventory.png",
  "./assets/nav/ar.png",
  "./assets/nav/ap.png",
  "./assets/nav/bank.png",
  "./assets/nav/journal.png",
  "./assets/nav/reports.png",
  "./assets/nav/directory.png",
  "./assets/nav/settings.png",
  "./assets/nav/pos.png",
  "./assets/nav/quote.png",
  "./assets/nav/guide.png",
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
