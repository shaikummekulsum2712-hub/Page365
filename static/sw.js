const CACHE_NAME = "page365-shell-v12";
const SHELL_ASSETS = [
  "./index.html",
  "./manifest.json",
  "./icon.svg",
  "./css/base.css?v=3",
  "./css/drawer.css",
  "./css/today.css?v=4",
  "./css/habits.css?v=6",
  "./css/books.css",
  "./css/library.css?v=3",
  "./css/accomplishments.css?v=1",
  "./css/recaps.css?v=1",
  "./js/api.js?v=3",
  "./js/router.js?v=12",
  "./js/today.js?v=5",
  "./js/habits.js?v=6",
  "./js/books.js?v=4",
  "./js/library.js?v=5",
  "./js/recaps.js?v=3",
  "./js/chart.js?v=1",
  "./js/accomplishments.js?v=1"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || event.request.url.includes("/api/")) {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
