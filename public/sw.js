const CACHE_NAME = "recapkit-shell-v13";
const APP_SHELL = [
  "/",
  "/manifest.webmanifest",
  "/icon.svg",
  "/fonts/NotoSansMyanmar.ttf",
  "/ffmpeg/ffmpeg-core.js",
  "/ffmpeg/ffmpeg-core.wasm",
  "/ffmpeg/ffmpeg-worker.js",
  "/ffmpeg/ffmpeg-core-esm.js",
  "/ffmpeg/const.js",
  "/ffmpeg/errors.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: "reload" })));
    const page = await cache.match("/");
    const html = await page.text();
    const assets = [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)]
      .map((match) => match[1].replace(/&amp;/g, "&"));
    await cache.addAll([...new Set(assets)].map((url) => new Request(url, { cache: "reload" })));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith("recapkit-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const client = windows.find((window) => new URL(window.url).origin === self.location.origin);
    if (client) {
      await client.focus();
      client.postMessage({ type: "recapkit-export-ready" });
    } else {
      await self.clients.openWindow("/?export=ready");
    }
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const navigation = event.request.mode === "navigate" && url.pathname === "/";
  const asset = APP_SHELL.includes(url.pathname) && url.pathname !== "/" || url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/ai-runtime/");
  if ((!navigation && !asset) || event.request.headers.has("range")) return;

  event.respondWith((async () => {
    try {
      const response = await fetch(event.request, { cache: "no-cache" });
      if (response.ok) {
        try {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(navigation ? "/" : event.request, response.clone());
        } catch (error) {
          console.error("ClipNest offline cache update failed:", error);
        }
      }
      return response;
    } catch (error) {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(navigation ? "/" : event.request);
      if (cached) return cached;
      throw error;
    }
  })());
});
