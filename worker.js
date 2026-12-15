const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36";
const API_USER_AGENT = "EZLyricsWeb-Worker/1.1 (https://github.com/IsthatNyte/ezlyricsweb)";

const PREFIX_ALLOWLIST = [
  { prefix: "/api/lyrics/lrclib/", upstream: "https://lrclib.net/api/" },
  { prefix: "/api/lyrics/spicy/", upstream: "https://api.spicylyrics.org/" },
];

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  "mzstatic.com",
  "apple.com",
  "dzcdn.net",
  "scdn.co",
  "sndcdn.com",
  "ytimg.com",
  "googlevideo.com",
  "audius.co",
];

let cachedScClientId = "";
let cachedScAt = 0;

async function getSoundCloudClientId() {
  if (cachedScClientId && Date.now() - cachedScAt < 3600_000) {
    return cachedScClientId;
  }
  try {
    const htmlRes = await fetch("https://soundcloud.com", {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(3000),
      cf: { cacheTtl: 3600, cacheEverything: true },
    });
    if (!htmlRes.ok) return "";
    const html = await htmlRes.text();
    const jsMatches = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g)].map(
      (m) => m[0]
    );
    for (const jsUrl of jsMatches.slice(-4)) {
      const jsRes = await fetch(jsUrl, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(3000),
        cf: { cacheTtl: 3600, cacheEverything: true },
      });
      if (!jsRes.ok) continue;
      const js = await jsRes.text();
      const cidMatch = /client_id:"([A-Za-z0-9]{20,40})"/.exec(js);
      if (cidMatch && cidMatch[1]) {
        cachedScClientId = cidMatch[1];
        cachedScAt = Date.now();
        return cachedScClientId;
      }
    }
  } catch {
    // Ignore
  }
  return "";
}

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
  const term = (url.searchParams.get("term") || "").trim();
  const limit = url.searchParams.get("limit") || "12";
  const upstreamUrl = `https://itunes.apple.com/${tail}${url.search}`;

  try {
    const res = await fetch(upstreamUrl, {
      headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(3000),
      cf: { cacheTtl: 86400, cacheEverything: true },
    });
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.results) && data.results.length > 0) {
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
        return jsonResponse(data, 200, 86400);
      }
    }
  } catch {
    // Fallback to Deezer
  }

  if (term) {
    try {
      const dzRes = await fetch(
        `https://api.deezer.com/search?q=${encodeURIComponent(term)}&limit=${encodeURIComponent(limit)}`,
        {
          headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
          signal: AbortSignal.timeout(3500),
          cf: { cacheTtl: 86400, cacheEverything: true },
        }
      );
      if (dzRes.ok) {
        const dzData = await dzRes.json();
        const items = Array.isArray(dzData?.data) ? dzData.data : [];
        const results = items.map((t) => {
          const art = t?.album?.cover_xl || t?.album?.cover_big || t?.album?.cover_medium || "";
          const prev = typeof t?.preview === "string" ? t.preview : "";
          return {
            trackName: String(t?.title || ""),
            artistName: String(t?.artist?.name || ""),
            collectionName: String(t?.album?.title || ""),
            trackTimeMillis: typeof t?.duration === "number" ? t.duration * 1000 : 0,
            artworkUrl100: art ? `/api/media?u=${encodeURIComponent(art)}` : "",
            previewUrl: prev ? `/api/media?u=${encodeURIComponent(prev)}` : "",
          };
        });
        return jsonResponse({ results }, 200, 86400);
      }
    } catch {
      // Ignore
    }
  }

  return jsonResponse({ results: [] }, 200, 60);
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

const AUDIO_EXT_MIME = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".opus": "audio/ogg",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
};

function guessAudioMime(key) {
  const lower = String(key || "").toLowerCase();
  for (const [ext, mime] of Object.entries(AUDIO_EXT_MIME)) {
    if (lower.endsWith(ext)) return mime;
  }
  return "";
}

function parseTrackFromKey(key) {
  const base = String(key || "").split("/").pop() || String(key || "");
  const noExt = base.replace(/\.[^.]+$/, "").trim();
  const dashIdx = noExt.indexOf(" - ");
  if (dashIdx > 0) {
    return {
      artist: noExt.slice(0, dashIdx).trim(),
      title: noExt.slice(dashIdx + 3).trim(),
    };
  }
  return { artist: "", title: noExt };
}

let cachedR2Tracks = [];
let cachedR2At = 0;

async function listR2Tracks(env) {
  if (!env || !env.MUSIC_BUCKET) return null;
  if (cachedR2Tracks.length > 0 && Date.now() - cachedR2At < 300_000) {
    return cachedR2Tracks;
  }
  const tracks = [];
  let cursor = undefined;
  for (let page = 0; page < 5; page++) {
    const listed = await env.MUSIC_BUCKET.list({ cursor, limit: 250 });
    const objs = Array.isArray(listed?.objects) ? listed.objects : [];
    for (const obj of objs) {
      const mime = guessAudioMime(obj.key);
      if (!mime) continue;
      const meta = parseTrackFromKey(obj.key);
      tracks.push({
        key: obj.key,
        title: meta.title,
        artist: meta.artist,
        size: Number(obj.size) || 0,
        contentType: mime,
        streamUrl: `/api/r2/track/${encodeURIComponent(obj.key)}`,
      });
    }
    if (!listed?.truncated || !listed?.cursor) break;
    cursor = listed.cursor;
  }
  cachedR2Tracks = tracks;
  cachedR2At = Date.now();
  return tracks;
}

async function handleR2List(env) {
  try {
    const tracks = await listR2Tracks(env);
    if (tracks === null) {
      return jsonResponse({ configured: false, tracks: [] }, 200, 60);
    }
    return jsonResponse({ configured: true, tracks }, 200, 120);
  } catch {
    return jsonResponse({ configured: false, tracks: [] }, 200, 30);
  }
}

async function handleR2Track(request, env, rawKey) {
  if (!env || !env.MUSIC_BUCKET) {
    return new Response("R2 not configured", { status: 404 });
  }
  let key = "";
  try {
    key = decodeURIComponent(rawKey);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }
  if (!key) return new Response("Not Found", { status: 404 });

  const mime = guessAudioMime(key) || "audio/mpeg";
  const rangeHeader = request.headers.get("Range");

  try {
    if (rangeHeader) {
      const head = await env.MUSIC_BUCKET.head(key);
      if (!head) return new Response("Not Found", { status: 404 });
      const total = Number(head.size) || 0;
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      if (!match || total <= 0) {
        return new Response("Range Not Satisfiable", { status: 416 });
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      if (start >= total || start > end) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${total}` },
        });
      }
      const length = end - start + 1;
      const obj = await env.MUSIC_BUCKET.get(key, { range: { offset: start, length } });
      if (!obj || !obj.body) return new Response("Not Found", { status: 404 });
      return new Response(obj.body, {
        status: 206,
        statusText: "Partial Content",
        headers: {
          "Content-Type": obj.httpMetadata?.contentType || mime,
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Content-Length": String(length),
          "Accept-Ranges": "bytes",
          "Cache-Control": "public, max-age=86400",
          "access-control-allow-origin": "*",
        },
      });
    }

    const obj = await env.MUSIC_BUCKET.get(key);
    if (!obj || !obj.body) return new Response("Not Found", { status: 404 });
    return new Response(obj.body, {
      status: 200,
      headers: {
        "Content-Type": obj.httpMetadata?.contentType || mime,
        "Content-Length": String(obj.size),
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=86400",
        "access-control-allow-origin": "*",
      },
    });
  } catch {
    return new Response("R2 read failed", { status: 502 });
  }
}

async function handleStreamResolve(url, env) {
  const artist = (url.searchParams.get("artist") || "").trim();
  const title = (url.searchParams.get("title") || "").trim();
  if (!title) return jsonResponse({ ok: false, error: "Missing title" }, 400, 60);

  const mainArtist = (artist.split(",")[0] || "").trim();
  const q = mainArtist ? `${mainArtist} ${title}` : title;
  const coverUrl = `/api/cover?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`;

  // 0. Check Cloudflare R2 bucket first for instant full-length track
  try {
    const r2Tracks = await listR2Tracks(env);
    if (r2Tracks && r2Tracks.length > 0) {
      const wantTitle = title.toLowerCase();
      const wantArtist = mainArtist.toLowerCase();
      const hit = r2Tracks.find((t) => {
        const tTitle = t.title.toLowerCase();
        const tArtist = t.artist.toLowerCase();
        const titleMatch = tTitle === wantTitle || tTitle.includes(wantTitle) || wantTitle.includes(tTitle);
        if (!titleMatch) return false;
        if (!wantArtist || !tArtist) return true;
        return tArtist.includes(wantArtist) || wantArtist.includes(tArtist);
      });
      if (hit) {
        return jsonResponse(
          {
            ok: true,
            streamUrl: hit.streamUrl,
            coverUrl,
            duration: 0,
            source: "r2",
          },
          200,
          300
        );
      }
    }
  } catch {
    // Fall through to external stream resolution
  }

  // 1. Try SoundCloud progressive full-track MP3 stream (proxied through /api/media)
  try {
    const cid = await getSoundCloudClientId();
    if (cid) {
      const scRes = await fetch(
        `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&client_id=${encodeURIComponent(cid)}&limit=5`,
        {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
          signal: AbortSignal.timeout(3000),
          cf: { cacheTtl: 3600, cacheEverything: true },
        }
      );
      if (scRes.ok) {
        const scData = await scRes.json();
        const items = Array.isArray(scData?.collection) ? scData.collection : [];
        for (const item of items) {
          const durSec = Math.round((Number(item?.duration) || 0) / 1000);
          if (durSec < 45) continue;
          const transcodings = Array.isArray(item?.media?.transcodings) ? item.media.transcodings : [];
          const prog = transcodings.find(
            (t) => t?.format?.protocol === "progressive" && typeof t?.url === "string"
          );
          if (!prog) continue;
          const trRes = await fetch(`${prog.url}?client_id=${encodeURIComponent(cid)}`, {
            headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
            signal: AbortSignal.timeout(3000),
          });
          if (!trRes.ok) continue;
          const trData = await trRes.json();
          if (typeof trData?.url === "string" && trData.url) {
            return jsonResponse(
              {
                ok: true,
                streamUrl: `/api/media?u=${encodeURIComponent(trData.url)}`,
                coverUrl,
                duration: durSec,
                source: "soundcloud",
              },
              200,
              1800
            );
          }
        }
      }
    }
  } catch {
    // Fallback to Deezer
  }

  // 2. Reliable Cloudflare-friendly fallback: Deezer audio stream proxied through /api/media
  try {
    const dzRes = await fetch(
      `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=3`,
      {
        headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(3500),
        cf: { cacheTtl: 86400, cacheEverything: true },
      }
    );
    if (dzRes.ok) {
      const dzData = await dzRes.json();
      const hit = Array.isArray(dzData?.data)
        ? dzData.data.find((r) => typeof r?.preview === "string" && r.preview)
        : null;
      if (hit) {
        return jsonResponse(
          {
            ok: true,
            streamUrl: `/api/media?u=${encodeURIComponent(hit.preview)}`,
            coverUrl,
            duration: 30,
            source: "deezer",
          },
          200,
          300
        );
      }
    }
  } catch {
    // Fallback to iTunes
  }

  // 3. Secondary fallback: iTunes preview proxied through /api/media
  try {
    const itRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(`${title} ${mainArtist}`.trim())}&entity=song&limit=3`,
      {
        headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(3000),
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
          300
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

    if (url.pathname === "/api/r2/list") return handleR2List(env);
    if (url.pathname.startsWith("/api/r2/track/")) {
      return handleR2Track(request, env, url.pathname.slice("/api/r2/track/".length));
    }
    if (url.pathname === "/api/media") return handleMediaProxy(request, url);
    if (url.pathname === "/api/cover") return handleCoverLookup(url);
    if (url.pathname === "/api/stream") return handleStreamResolve(url, env);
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
