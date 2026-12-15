const USER_AGENT = "EZLyricsWeb-Worker/1.0 (https://github.com/IsthatNyte/ezlyricsweb)";

const ALLOWLIST = [
  { prefix: "/api/lyrics/lrclib/", upstream: "https://lrclib.net/api/" },
  { prefix: "/api/lyrics/spicy/", upstream: "https://api.spicylyrics.org/" },
  { prefix: "/api/search/", upstream: "https://itunes.apple.com/" },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Route /api/* only; everything else falls through to static assets
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, HEAD, OPTIONS",
          "access-control-allow-headers": "Range, Accept, Content-Type",
        },
      });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const matched = ALLOWLIST.find((entry) => url.pathname.startsWith(entry.prefix));
    if (!matched) {
      return new Response("Not Found", { status: 404 });
    }

    const tail = url.pathname.slice(matched.prefix.length);
    const upstreamUrl = `${matched.upstream}${tail}${url.search}`;

    const upstreamHeaders = new Headers();
    upstreamHeaders.set("User-Agent", USER_AGENT);
    upstreamHeaders.set("Accept", "application/json");

    const rangeHeader = request.headers.get("Range");
    if (rangeHeader) {
      upstreamHeaders.set("Range", rangeHeader);
    }

    if (matched.prefix === "/api/lyrics/spicy/" && env && env.SPICY_LYRICS_API_KEY) {
      upstreamHeaders.set("Authorization", `Bearer ${env.SPICY_LYRICS_API_KEY}`);
      upstreamHeaders.set("X-API-Key", env.SPICY_LYRICS_API_KEY);
    }

    try {
      const upstreamRes = await fetch(upstreamUrl, {
        method: request.method,
        headers: upstreamHeaders,
        cf: {
          cacheTtl: 86400,
          cacheEverything: true,
        },
      });

      const outHeaders = new Headers();
      const contentType = upstreamRes.headers.get("Content-Type");
      if (contentType) outHeaders.set("Content-Type", contentType);
      const contentLength = upstreamRes.headers.get("Content-Length");
      if (contentLength) outHeaders.set("Content-Length", contentLength);
      const contentRange = upstreamRes.headers.get("Content-Range");
      if (contentRange) outHeaders.set("Content-Range", contentRange);
      const acceptRanges = upstreamRes.headers.get("Accept-Ranges");
      if (acceptRanges) outHeaders.set("Accept-Ranges", acceptRanges);

      outHeaders.set("Cache-Control", "public, max-age=86400");
      outHeaders.set("access-control-allow-origin", "*");

      // Stream body directly without buffering
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: outHeaders,
      });
    } catch {
      return new Response(JSON.stringify({ error: "Upstream unavailable" }), {
        status: 502,
        headers: {
          "Content-Type": "application/json",
          "access-control-allow-origin": "*",
        },
      });
    }
  },
};
