const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36";
const API_USER_AGENT = "EZLyricsWeb-Worker/1.1 (https://github.com/IsthatNyte/ezlyricsweb)";

const PREFIX_ALLOWLIST = [
  { prefix: "/api/lyrics/lrclib/", upstream: "https://lrclib.net/api/" },
  { prefix: "/api/lyrics/spicy/", upstream: "https://api.spicylyrics.org/" },
];

const PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://api.piped.yt",
];

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  "mzstatic.com",
  "apple.com",
  "dzcdn.net",
  "scdn.co",
  "ytimg.com",
  "googlevideo.com",
  "kavin.rocks",
  "adminforge.de",
  "piped.yt",
  "audius.co",
];

function isAllowedMediaHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return ALLOWED_MEDIA_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

function jsonResponse(payload, status = 200, maxAge = 86400) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${maxAge}`,
      "access-control-allow-origin": "*",
    },
  });
}

async function handleMediaProxy(request, url) {
  const target = url.searchParams.get("u") || "";
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || !isAllowedMediaHost(parsed.hostname)) {
    return new Response("Forbidden Host", { status: 403 });
  }

  const headers = new Headers();
  headers.set("User-Agent", USER_AGENT);
  const range = request.headers.get("Range");
  if (range) headers.set("Range", range);

  try {
    const upstreamRes = await fetch(parsed.toString(), {
      method: request.method,
      headers,
      cf: { cacheTtl: 86400, cacheEverything: true },
    });

    const outHeaders = new Headers();
    for (const h of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"]) {
      const v = upstreamRes.headers.get(h);
      if (v) outHeaders.set(h, v);
    }
    outHeaders.set("Cache-Control", "public, max-age=86400");
    outHeaders.set("access-control-allow-origin", "*");

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: outHeaders,
    });
  } catch {
    return new Response("Media upstream unavailable", { status: 502 });
  }
}

async function handleItunesSearch(url) {
  const tail = url.pathname.slice("/api/search/".length);
  const upstreamUrl = `https://itunes.apple.com/${tail}${url.search}`;
  try {
    const res = await fetch(upstreamUrl, {
      headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
      cf: { cacheTtl: 86400, cacheEverything: true },
    });
    if (!res.ok) return jsonResponse({ results: [] }, res.status, 300);
    const data = await res.json();
    // Rewrite every external artworkUrl & previewUrl to same-origin /api/media so browser NEVER sees external URLs
    if (data && Array.isArray(data.results)) {
      data.results = data.results.map((item) => {
        const copy = { ...item };
        if (typeof copy.artworkUrl100 === "string" && copy.artworkUrl100) {
          const hiRes = copy.artworkUrl100.replace("100x100bb", "600x600bb");
          copy.artworkUrl100 = `/api/media?u=${encodeURIComponent(hiRes)}`;
        }
        if (typeof copy.previewUrl === "string" && copy.previewUrl) {
          copy.previewUrl = `/api/media?u=${encodeURIComponent(copy.previewUrl)}`;
        }
        return copy;
      });
    }
    return jsonResponse(data, 200, 86400);
  } catch {
    return jsonResponse({ results: [] }, 502, 60);
  }
}

async function handleCoverLookup(url) {
  const artist = (url.searchParams.get("artist") || "").trim();
  const title = (url.searchParams.get("title") || "").trim();
  if (!title) return new Response("Missing title", { status: 400 });

  const q = `${title} ${artist.split(",")[0] || ""}`.trim();
  let coverTarget = "";

  try {
    const itRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=3`,
      {
        headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
        cf: { cacheTtl: 86400, cacheEverything: true },
      }
    );
    if (itRes.ok) {
      const itData = await itRes.json();
      const art = itData?.results?.[0]?.artworkUrl100;
      if (typeof art === "string" && art) {
        coverTarget = art.replace("100x100bb", "600x600bb");
      }
    }
  } catch {
    // Fallback to Deezer
  }

  if (!coverTarget) {
    try {
      const dzRes = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=1`, {
        headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
        cf: { cacheTtl: 86400, cacheEverything: true },
      });
      if (dzRes.ok) {
        const dzData = await dzRes.json();
        const art = dzData?.data?.[0]?.album?.cover_xl || dzData?.data?.[0]?.album?.cover_big;
        if (typeof art === "string" && art) coverTarget = art;
      }
    } catch {
      // Ignore
    }
  }

  if (!coverTarget) return new Response("Not Found", { status: 404 });

  try {
    const imgRes = await fetch(coverTarget, {
      headers: { "User-Agent": USER_AGENT },
      cf: { cacheTtl: 86400, cacheEverything: true },
    });
    if (!imgRes.ok) return new Response("Not Found", { status: 404 });
    return new Response(imgRes.body, {
      status: 200,
      headers: {
        "Content-Type": imgRes.headers.get("Content-Type") || "image/jpeg",
        "Cache-Control": "public, max-age=86400",
        "access-control-allow-origin": "*",
      },
    });
  } catch {
    return new Response("Not Found", { status: 404 });
  }
}

async function handleStreamResolve(url) {
  const artist = (url.searchParams.get("artist") || "").trim();
  const title = (url.searchParams.get("title") || "").trim();
  if (!title) return jsonResponse({ ok: false, error: "Missing title" }, 400, 60);

  const mainArtist = (artist.split(",")[0] || "").trim();
  const q = mainArtist ? `${mainArtist} - ${title} audio` : `${title} audio`;
  const coverUrl = `/api/cover?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`;

  // 1. Try public Piped API instances for full audio stream (proxied through /api/media)
  for (const base of PIPED_INSTANCES) {
    try {
      const searchRes = await fetch(
        `${base}/search?q=${encodeURIComponent(q)}&filter=music_songs`,
        {
          headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
          cf: { cacheTtl: 3600, cacheEverything: true },
        }
      );
      if (!searchRes.ok) continue;
      const searchData = await searchRes.json();
      const first = Array.isArray(searchData?.items) ? searchData.items[0] : null;
      const vidUrl = typeof first?.url === "string" ? first.url : "";
      const idMatch = /[?&]v=([A-Za-z0-9_-]{11})/.exec(vidUrl);
      const vidId = idMatch ? idMatch[1] : "";
      if (!vidId) continue;

      const streamRes = await fetch(`${base}/streams/${vidId}`, {
        headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
        cf: { cacheTtl: 1800, cacheEverything: true },
      });
      if (!streamRes.ok) continue;
      const streamData = await streamRes.json();
      const audioStreams = Array.isArray(streamData?.audioStreams) ? streamData.audioStreams : [];
      const best =
        audioStreams.find((s) => typeof s?.mimeType === "string" && s.mimeType.includes("mp4")) ||
        audioStreams[0];
      if (best && typeof best.url === "string" && best.url) {
        return jsonResponse(
          {
            ok: true,
            streamUrl: `/api/media?u=${encodeURIComponent(best.url)}`,
            coverUrl,
            duration: typeof streamData?.duration === "number" ? streamData.duration : 0,
            source: "piped",
          },
          200,
          1800
        );
      }
    } catch {
      // Try next instance
    }
  }

  // 2. Fallback: iTunes 30-second preview proxied through /api/media
  try {
    const itRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(`${title} ${mainArtist}`.trim())}&entity=song&limit=3`,
      {
        headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
        cf: { cacheTtl: 86400, cacheEverything: true },
      }
    );
    if (itRes.ok) {
      const itData = await itRes.json();
      const hit = Array.isArray(itData?.results)
        ? itData.results.find((r) => typeof r?.previewUrl === "string" && r.previewUrl)
        : null;
      if (hit) {
        return jsonResponse(
          {
            ok: true,
            streamUrl: `/api/media?u=${encodeURIComponent(hit.previewUrl)}`,
            coverUrl,
            duration: 30,
            source: "preview",
          },
          200,
          86400
        );
      }
    }
  } catch {
    // Ignore
  }

  return jsonResponse({ ok: false, error: "Audio source unavailable" }, 404, 60);
}

async function handleSpotifyImport(url) {
  const raw = (url.searchParams.get("url") || "").trim();
  const match = /(?:playlist[:/])([A-Za-z0-9]{10,})/.exec(raw);
  if (!match) return jsonResponse({ ok: false, error: "Invalid Spotify playlist URL" }, 400, 60);

  const pid = match[1];
  try {
    const res = await fetch(`https://open.spotify.com/embed/playlist/${pid}`, {
      headers: { "User-Agent": USER_AGENT },
      cf: { cacheTtl: 3600, cacheEverything: true },
    });
    if (!res.ok) return jsonResponse({ ok: false, error: "Playlist must be public" }, 404, 60);
    const html = await res.text();
    const nextMatch = /<script\s+id="__NEXT_DATA__"\s+type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    if (!nextMatch) return jsonResponse({ ok: false, error: "Could not parse playlist" }, 502, 60);

    const parsed = JSON.parse(nextMatch[1]);
    const entity = parsed?.props?.pageProps?.state?.data?.entity;
    const name = String(entity?.name || entity?.title || "Spotify Playlist").trim();
    const rawTracks = Array.isArray(entity?.trackList) ? entity.trackList : [];
    const tracks = rawTracks
      .map((t) => ({
        title: String(t?.title || "").trim(),
        artist: String(t?.subtitle || "").trim(),
        duration: typeof t?.duration === "number" ? Math.round(t.duration / 1000) : 0,
      }))
      .filter((t) => t.title.length > 0);

    if (tracks.length === 0) return jsonResponse({ ok: false, error: "No tracks found" }, 404, 60);
    return jsonResponse({ ok: true, id: `sp_${pid}`, name, source: "spotify", tracks }, 200, 3600);
  } catch {
    return jsonResponse({ ok: false, error: "Spotify import failed" }, 502, 60);
  }
}

async function handleYoutubeImport(url) {
  const raw = (url.searchParams.get("url") || "").trim();
  const match = /[?&]list=([A-Za-z0-9_-]{10,})/.exec(raw);
  if (!match) return jsonResponse({ ok: false, error: "Invalid YouTube playlist URL" }, 400, 60);

  const listId = match[1];
  try {
    const res = await fetch(`https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.9" },
      cf: { cacheTtl: 3600, cacheEverything: true },
    });
    if (!res.ok) return jsonResponse({ ok: false, error: "Playlist must be public" }, 404, 60);
    const html = await res.text();
    const initMatch = /var ytInitialData\s*=\s*(\{[\s\S]*?\});<\/script>/.exec(html);
    if (!initMatch) return jsonResponse({ ok: false, error: "Could not parse YouTube playlist" }, 502, 60);

    const data = JSON.parse(initMatch[1]);
    const name = String(
      data?.metadata?.playlistMetadataRenderer?.title || "YouTube Playlist"
    ).trim();

    const contents =
      data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
        ?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents?.[0]
        ?.playlistVideoListRenderer?.contents || [];

    const tracks = [];
    for (const item of contents) {
      const v = item?.playlistVideoRenderer;
      if (!v) continue;
      const rawTitle = String(v?.title?.runs?.[0]?.text || "").trim();
      const channel = String(v?.shortBylineText?.runs?.[0]?.text || "")
        .replace(/\s*-\s*Topic$/i, "")
        .trim();
      const durSec = Number(v?.lengthSeconds || 0);
      if (!rawTitle) continue;

      let title = rawTitle;
      let artist = channel || "Unknown Artist";
      if (rawTitle.includes(" - ")) {
        const idx = rawTitle.indexOf(" - ");
        artist = rawTitle.slice(0, idx).trim();
        title = rawTitle.slice(idx + 3).trim();
      }
      tracks.push({ title, artist, duration: Number.isFinite(durSec) ? durSec : 0 });
    }

    if (tracks.length === 0) return jsonResponse({ ok: false, error: "No tracks found" }, 404, 60);
    return jsonResponse({ ok: true, id: `yt_${listId}`, name, source: "youtube", tracks }, 200, 3600);
  } catch {
    return jsonResponse({ ok: false, error: "YouTube import failed" }, 502, 60);
  }
}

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

    if (url.pathname === "/api/media") return handleMediaProxy(request, url);
    if (url.pathname === "/api/cover") return handleCoverLookup(url);
    if (url.pathname === "/api/stream") return handleStreamResolve(url);
    if (url.pathname === "/api/import/spotify") return handleSpotifyImport(url);
    if (url.pathname === "/api/import/youtube") return handleYoutubeImport(url);
    if (url.pathname.startsWith("/api/search/")) return handleItunesSearch(url);

    const matched = PREFIX_ALLOWLIST.find((entry) => url.pathname.startsWith(entry.prefix));
    if (!matched) {
      return new Response("Not Found", { status: 404 });
    }

    const tail = url.pathname.slice(matched.prefix.length);
    const upstreamUrl = `${matched.upstream}${tail}${url.search}`;

    const upstreamHeaders = new Headers();
    upstreamHeaders.set("User-Agent", API_USER_AGENT);
    upstreamHeaders.set("Accept", "application/json");

    const rangeHeader = request.headers.get("Range");
    if (rangeHeader) upstreamHeaders.set("Range", rangeHeader);

    if (matched.prefix === "/api/lyrics/spicy/" && env && env.SPICY_LYRICS_API_KEY) {
      upstreamHeaders.set("Authorization", `Bearer ${env.SPICY_LYRICS_API_KEY}`);
      upstreamHeaders.set("X-API-Key", env.SPICY_LYRICS_API_KEY);
    }

    try {
      const upstreamRes = await fetch(upstreamUrl, {
        method: request.method,
        headers: upstreamHeaders,
        cf: { cacheTtl: 86400, cacheEverything: true },
      });

      const outHeaders = new Headers();
      for (const h of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"]) {
        const v = upstreamRes.headers.get(h);
        if (v) outHeaders.set(h, v);
      }
      outHeaders.set("Cache-Control", "public, max-age=86400");
      outHeaders.set("access-control-allow-origin", "*");

      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: outHeaders,
      });
    } catch {
      return jsonResponse({ error: "Upstream unavailable" }, 502, 60);
    }
  },
};
