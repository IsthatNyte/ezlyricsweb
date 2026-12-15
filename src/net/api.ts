// The ONLY module in src/ allowed to call fetch(). Relative paths only.

export interface SnapshotRecord {
  readonly found: boolean;
  readonly artist: string;
  readonly title: string;
  readonly duration: number;
  readonly syncedLyrics: string;
  readonly plainLyrics: string;
}

export interface SnapshotManifestEntry {
  readonly hash: string;
  readonly artist: string;
  readonly title: string;
  readonly duration: number;
  readonly path: string;
}

export interface LrclibApiResponse {
  readonly trackName?: string;
  readonly artistName?: string;
  readonly duration?: number;
  readonly syncedLyrics?: string;
  readonly plainLyrics?: string;
}

export interface ItunesSearchResult {
  readonly trackName: string;
  readonly artistName: string;
  readonly collectionName: string;
  readonly durationSec: number;
  readonly artworkUrl: string;
  readonly previewUrl: string;
}

export interface WorkerStreamResponse {
  readonly ok: boolean;
  readonly streamUrl?: string;
  readonly youtubeId?: string;
  readonly youtubeIds?: readonly string[];
  readonly coverUrl?: string;
  readonly duration?: number;
  readonly source?: string;
  readonly error?: string;
}

export interface R2TrackItem {
  readonly key: string;
  readonly title: string;
  readonly artist: string;
  readonly size: number;
  readonly contentType: string;
  readonly streamUrl: string;
}

export interface R2LibraryResponse {
  readonly configured: boolean;
  readonly tracks: readonly R2TrackItem[];
}

export interface WorkerPlaylistImportResponse {
  readonly ok: boolean;
  readonly id?: string;
  readonly name?: string;
  readonly source?: "spotify" | "youtube";
  readonly tracks?: readonly {
    readonly title: string;
    readonly artist: string;
    readonly duration: number;
  }[];
  readonly error?: string;
}

export function buildWorkerCoverUrl(artist: string, title: string): string {
  const params = new URLSearchParams({ artist, title });
  return `/api/cover?${params.toString()}`;
}

export async function fetchR2Library(): Promise<R2LibraryResponse> {
  try {
    const res = await fetch("/api/r2/list");
    if (!res.ok) return { configured: false, tracks: [] };
    const data: unknown = await res.json();
    if (typeof data === "object" && data !== null && "tracks" in data) {
      const obj = data as { configured?: unknown; tracks?: unknown };
      return {
        configured: Boolean(obj.configured),
        tracks: Array.isArray(obj.tracks) ? (obj.tracks as R2TrackItem[]) : [],
      };
    }
    return { configured: false, tracks: [] };
  } catch {
    return { configured: false, tracks: [] };
  }
}

// Opt-in direct iTunes JSONP fallback (ONLY invoked when user explicitly enables Direct Fallback in Theme Studio)
function directItunesJsonp(term: string, limit: number): Promise<readonly Record<string, unknown>[]> {
  return new Promise((resolve) => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      resolve([]);
      return;
    }
    const cbName = `__ezItunesCb_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const win = window as unknown as Record<string, unknown>;
    let settled = false;
    const script = document.createElement("script");

    const cleanup = (): void => {
      delete win[cbName];
      script.remove();
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve([]);
    }, 5000);

    win[cbName] = (payload: unknown): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      if (typeof payload === "object" && payload !== null && "results" in payload) {
        const list = (payload as { readonly results?: unknown }).results;
        if (Array.isArray(list)) {
          resolve(list.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null));
          return;
        }
      }
      resolve([]);
    };

    const params = new URLSearchParams({
      term,
      entity: "song",
      limit: String(limit),
      callback: cbName,
    });
    script.src = `https://itunes.apple.com/search?${params.toString()}`;
    script.async = true;
    script.onerror = (): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve([]);
    };
    document.head.appendChild(script);
  });
}

export async function fetchWorkerStream(
  artist: string,
  title: string,
  allowDirectFallback = false
): Promise<WorkerStreamResponse | null> {
  let workerPayload: WorkerStreamResponse | null = null;
  try {
    const params = new URLSearchParams({ artist, title });
    if (allowDirectFallback) params.set("prefer", "direct");
    const res = await fetch(`/api/stream?${params.toString()}`);
    if (res.ok) {
      workerPayload = (await res.json()) as WorkerStreamResponse;
      if (workerPayload.ok && workerPayload.streamUrl) return workerPayload;
    }
  } catch {
    // Fall through to optional direct bypass
  }

  // Worker bypass (Direct Fallback): play full-length YouTube track when Worker has no direct MP3
  if (allowDirectFallback) {
    const ytList =
      workerPayload?.youtubeIds && workerPayload.youtubeIds.length > 0
        ? workerPayload.youtubeIds
        : workerPayload?.youtubeId
          ? [workerPayload.youtubeId]
          : [];
    if (ytList.length > 0) {
      return {
        ok: true,
        streamUrl: `youtube:${ytList.join(",")}`,
        ...(workerPayload?.coverUrl ? { coverUrl: workerPayload.coverUrl } : {}),
        duration: 0,
        source: "youtube-direct",
      };
    }

    // If Worker itself is unreachable (e.g. GitHub Pages), fall back to iTunes metadata/preview
    const q = `${title} ${artist.split(",")[0] ?? ""}`.trim();
    const list = await directItunesJsonp(q, 3);
    const hit = list.find((r) => typeof r.previewUrl === "string" && r.previewUrl.length > 0);
    if (hit && typeof hit.previewUrl === "string") {
      const rawArt = typeof hit.artworkUrl100 === "string" ? hit.artworkUrl100 : "";
      const coverUrl = rawArt ? rawArt.replace("100x100bb", "600x600bb") : undefined;
      return {
        ok: true,
        streamUrl: hit.previewUrl,
        ...(coverUrl ? { coverUrl } : {}),
        duration: 30,
        source: "direct-itunes",
      };
    }
  }

  return workerPayload;
}

export async function fetchWorkerImportPlaylist(
  playlistUrl: string
): Promise<WorkerPlaylistImportResponse> {
  const trimmed = playlistUrl.trim();
  const isYoutube = trimmed.includes("list=");
  const endpoint = isYoutube ? "/api/import/youtube" : "/api/import/spotify";
  try {
    const params = new URLSearchParams({ url: trimmed });
    const res = await fetch(`${endpoint}?${params.toString()}`);
    if (!res.ok) {
      return { ok: false, error: "Worker unavailable (deploy to Cloudflare Pages for URL import)" };
    }
    return (await res.json()) as WorkerPlaylistImportResponse;
  } catch {
    return { ok: false, error: "Network or Worker unavailable" };
  }
}

export async function fetchBundledSnapshot(hash: string): Promise<SnapshotRecord | null> {
  try {
    const res = await fetch(`./lyrics/${encodeURIComponent(hash)}.json`);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (typeof data === "object" && data !== null && "found" in data) {
      return data as SnapshotRecord;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchSnapshotManifest(): Promise<readonly SnapshotManifestEntry[]> {
  try {
    const res = await fetch("./lyrics/manifest.json");
    if (!res.ok) return [];
    const data: unknown = await res.json();
    return Array.isArray(data) ? (data as SnapshotManifestEntry[]) : [];
  } catch {
    return [];
  }
}

export async function fetchWorkerLrclibGet(
  artist: string,
  title: string,
  durationSec: number
): Promise<LrclibApiResponse | null> {
  try {
    const params = new URLSearchParams({
      artist_name: artist,
      track_name: title,
    });
    if (durationSec > 10) {
      params.set("duration", String(Math.round(durationSec)));
    }
    const res = await fetch(`/api/lyrics/lrclib/get?${params.toString()}`);
    if (!res.ok) return null;
    return (await res.json()) as LrclibApiResponse;
  } catch {
    return null;
  }
}

export async function fetchWorkerLrclibSearch(query: string): Promise<readonly LrclibApiResponse[]> {
  try {
    const params = new URLSearchParams({ q: query });
    const res = await fetch(`/api/lyrics/lrclib/search?${params.toString()}`);
    if (!res.ok) return [];
    const data: unknown = await res.json();
    return Array.isArray(data) ? (data as LrclibApiResponse[]) : [];
  } catch {
    return [];
  }
}

export async function fetchWorkerSpicySearch(
  artist: string,
  title: string,
  durationSec: number
): Promise<unknown> {
  try {
    const params = new URLSearchParams({ artist, title, limit: "5" });
    if (durationSec > 10) {
      params.set("duration", durationSec.toFixed(2));
    }
    const res = await fetch(`/api/lyrics/spicy/v1/tracks/search?${params.toString()}`);
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

export async function fetchWorkerSpicyLyricsById(trackId: string): Promise<unknown> {
  try {
    const res = await fetch(`/api/lyrics/spicy/v1/lyrics/${encodeURIComponent(trackId)}`);
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

function parseItunesItems(list: readonly unknown[]): ItunesSearchResult[] {
  const out: ItunesSearchResult[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const trackName = typeof rec.trackName === "string" ? rec.trackName.trim() : "";
    const artistName = typeof rec.artistName === "string" ? rec.artistName.trim() : "";
    if (!trackName || !artistName) continue;
    const collectionName = typeof rec.collectionName === "string" ? rec.collectionName : "";
    const millis = typeof rec.trackTimeMillis === "number" ? rec.trackTimeMillis : 0;
    const rawArt = typeof rec.artworkUrl100 === "string" ? rec.artworkUrl100 : "";
    const art = rawArt.startsWith("http") ? rawArt.replace("100x100bb", "600x600bb") : rawArt;
    const previewUrl = typeof rec.previewUrl === "string" ? rec.previewUrl : "";
    out.push({
      trackName,
      artistName,
      collectionName,
      durationSec: millis > 0 ? Math.round(millis / 1000) : 0,
      artworkUrl: art,
      previewUrl,
    });
  }
  return out;
}

export async function fetchWorkerItunesSearch(
  query: string,
  allowDirectFallback = false
): Promise<readonly ItunesSearchResult[]> {
  try {
    const params = new URLSearchParams({
      term: query,
      entity: "song",
      limit: "8",
    });
    const res = await fetch(`/api/search/search?${params.toString()}`);
    if (res.ok) {
      const raw: unknown = await res.json();
      if (typeof raw === "object" && raw !== null && "results" in raw) {
        const list = (raw as { readonly results?: unknown }).results;
        if (Array.isArray(list) && list.length > 0) {
          return parseItunesItems(list);
        }
      }
    }
  } catch {
    // Fall through to optional direct fallback
  }

  if (allowDirectFallback) {
    const list = await directItunesJsonp(query, 10);
    return parseItunesItems(list);
  }

  return [];
}
