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

export async function fetchWorkerStream(
  artist: string,
  title: string
): Promise<WorkerStreamResponse | null> {
  try {
    const params = new URLSearchParams({ artist, title });
    const res = await fetch(`/api/stream?${params.toString()}`);
    if (!res.ok) return null;
    return (await res.json()) as WorkerStreamResponse;
  } catch {
    return null;
  }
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

export async function fetchWorkerItunesSearch(query: string): Promise<readonly ItunesSearchResult[]> {
  try {
    const params = new URLSearchParams({
      term: query,
      entity: "song",
      limit: "8",
    });
    const res = await fetch(`/api/search/search?${params.toString()}`);
    if (!res.ok) return [];
    const raw: unknown = await res.json();
    if (typeof raw !== "object" || raw === null || !("results" in raw)) return [];
    const list = (raw as { readonly results?: unknown }).results;
    if (!Array.isArray(list)) return [];

    const out: ItunesSearchResult[] = [];
    for (const item of list) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as Record<string, unknown>;
      const trackName = typeof rec.trackName === "string" ? rec.trackName.trim() : "";
      const artistName = typeof rec.artistName === "string" ? rec.artistName.trim() : "";
      if (!trackName || !artistName) continue;
      const collectionName = typeof rec.collectionName === "string" ? rec.collectionName : "";
      const millis = typeof rec.trackTimeMillis === "number" ? rec.trackTimeMillis : 0;
      const art = typeof rec.artworkUrl100 === "string" ? rec.artworkUrl100 : "";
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
  } catch {
    return [];
  }
}
