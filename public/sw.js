const CACHE_VERSION = "ezlyrics-v6";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icons/logo.png",
  "./icons/logo_white_pure.png",
  "./lyrics/manifest.json",
];

async function safeCacheAdd(cache, url) {
  try {
    const res = await fetch(url);
    if (res && res.ok) {
      await cache.put(url, res);
    }
  } catch (err) {
    console.warn("[SW] Precache skipped:", url, err);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      await Promise.all(SHELL_ASSETS.map((url) => safeCacheAdd(cache, url)));

      // Precache the entire bundled lyrics snapshot without ever blocking install
      try {
        const manifestRes = await cache.match("./lyrics/manifest.json");
        if (manifestRes) {
          const entries = await manifestRes.json();
          if (Array.isArray(entries)) {
            const batchSize = 16;
            for (let i = 0; i < entries.length; i += batchSize) {
              const slice = entries.slice(i, i + batchSize);
              await Promise.all(
                slice.map((entry) => (entry && entry.path ? safeCacheAdd(cache, entry.path) : Promise.resolve()))
              );
            }
          }
        }
      } catch (err) {
        console.warn("[SW] Snapshot precache warning:", err);
      }

      self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

async function respondWithRange(request, cachedResponse) {
  const rangeHeader = request.headers.get("Range");
  if (!rangeHeader) return cachedResponse;

  const blob = await cachedResponse.blob();
  const total = blob.size;
  const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
  if (!match) return cachedResponse;

  const start = Number(match[1]);
  const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
  if (start >= total || start > end) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${total}` },
    });
  }

  const sliced = blob.slice(start, end + 1);
  return new Response(sliced, {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": cachedResponse.headers.get("Content-Type") || "audio/mpeg",
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Content-Length": String(sliced.size),
      "Accept-Ranges": "bytes",
    },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // CacheFirst with Range support for audio requests
  if (request.headers.has("Range")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_VERSION);
        const cached = await cache.match(url.href, { ignoreSearch: false });
        if (cached) {
          return respondWithRange(request, cached);
        }
        return fetch(request);
      })()
    );
    return;
  }

  // NetworkFirst for HTML navigations so new deploys load immediately while offline still works
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_VERSION);
        try {
          const fresh = await fetch(request);
          if (fresh && fresh.ok && fresh.status === 200) {
            cache.put("./index.html", fresh.clone()).catch(() => {});
          }
          return fresh;
        } catch {
          const cached = (await cache.match(request)) || (await cache.match("./index.html"));
          if (cached) return cached;
          return new Response("Offline", { status: 503 });
        }
      })()
    );
    return;
  }

  // NetworkFirst for /api/stream so signed audio URLs never expire from cache
  if (url.pathname === "/api/stream") {
    event.respondWith(
      (async () => {
        try {
          const networkRes = await fetch(request);
          return networkRes;
        } catch {
          return new Response(JSON.stringify({ ok: false, offline: true }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
      })()
    );
    return;
  }

  // CacheFirst for /api/*, /lyrics/*, and static assets
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(request);
      if (cached) return cached;

      try {
        const networkRes = await fetch(request);
        if (networkRes && networkRes.ok && networkRes.status === 200) {
          cache.put(request, networkRes.clone()).catch(() => {});
        }
        return networkRes;
      } catch {
        if (request.mode === "navigate") {
          const fallback = await cache.match("./index.html");
          if (fallback) return fallback;
        }
        return new Response(JSON.stringify({ offline: true }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
    })()
  );
});
