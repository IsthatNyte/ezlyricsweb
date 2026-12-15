import { readOpfsText, writeOpfsFile } from "./opfs";

export interface PlaylistTrackItem {
  readonly title: string;
  readonly artist: string;
  readonly duration: number;
}

export interface SavedPlaylist {
  readonly id: string;
  readonly name: string;
  readonly source: "spotify" | "youtube" | "file" | "custom";
  readonly tracks: readonly PlaylistTrackItem[];
}

const META_DIR = "meta";
const PLAYLISTS_FILE = "playlists.json";

export async function loadSavedPlaylists(): Promise<SavedPlaylist[]> {
  const raw = await readOpfsText(META_DIR, PLAYLISTS_FILE);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is SavedPlaylist => {
      return typeof x === "object" && x !== null && "id" in x && "name" in x && "tracks" in x;
    });
  } catch {
    return [];
  }
}

export async function savePlaylists(playlists: readonly SavedPlaylist[]): Promise<void> {
  await writeOpfsFile(META_DIR, PLAYLISTS_FILE, JSON.stringify(playlists));
}

export async function upsertPlaylist(playlist: SavedPlaylist): Promise<SavedPlaylist[]> {
  const existing = await loadSavedPlaylists();
  const filtered = existing.filter((p) => p.id !== playlist.id);
  const next = [playlist, ...filtered];
  await savePlaylists(next);
  return next;
}

export async function deletePlaylist(id: string): Promise<SavedPlaylist[]> {
  const existing = await loadSavedPlaylists();
  const next = existing.filter((p) => p.id !== id);
  await savePlaylists(next);
  return next;
}

export function exportPlaylistAsJson(playlist: SavedPlaylist): void {
  const blob = new Blob([JSON.stringify(playlist, null, 2)], { type: "application/json" });
  triggerDownload(blob, `${sanitizeFilename(playlist.name)}.json`);
}

export function exportAllPlaylistsAsJson(playlists: readonly SavedPlaylist[]): void {
  const blob = new Blob([JSON.stringify(playlists, null, 2)], { type: "application/json" });
  triggerDownload(blob, "ezlyrics-playlists.json");
}

export function exportPlaylistAsM3u(playlist: SavedPlaylist): void {
  const lines = ["#EXTM3U", `#PLAYLIST:${playlist.name}`];
  for (const t of playlist.tracks) {
    const dur = Math.max(0, Math.round(t.duration));
    lines.push(`#EXTINF:${dur},${t.artist} - ${t.title}`);
    lines.push(`${t.artist} - ${t.title}.mp3`);
  }
  const blob = new Blob([lines.join("\n")], { type: "audio/x-mpegurl" });
  triggerDownload(blob, `${sanitizeFilename(playlist.name)}.m3u`);
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9 _-]/g, "").trim() || "playlist";
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseM3uText(text: string, fallbackName: string): SavedPlaylist {
  let name = fallbackName;
  const tracks: PlaylistTrackItem[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#PLAYLIST:")) {
      const n = line.slice(10).trim();
      if (n) name = n;
    } else if (line.startsWith("#EXTINF:")) {
      const body = line.slice(8);
      const comma = body.indexOf(",");
      if (comma >= 0) {
        const dur = Number(body.slice(0, comma).trim());
        const label = body.slice(comma + 1).trim();
        const dash = label.indexOf(" - ");
        if (dash > 0) {
          tracks.push({
            artist: label.slice(0, dash).trim(),
            title: label.slice(dash + 3).trim(),
            duration: Number.isFinite(dur) && dur > 0 ? dur : 0,
          });
        } else if (label) {
          tracks.push({ artist: "Unknown Artist", title: label, duration: Number.isFinite(dur) && dur > 0 ? dur : 0 });
        }
      }
    }
  }
  return {
    id: `m3u_${Date.now().toString(36)}`,
    name,
    source: "file",
    tracks,
  };
}

export function importPlaylistFromFile(): Promise<SavedPlaylist[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,.m3u,.m3u8";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) {
        resolve([]);
        return;
      }
      void file.text().then((text) => {
        const lower = file.name.toLowerCase();
        if (lower.endsWith(".m3u") || lower.endsWith(".m3u8")) {
          const pl = parseM3uText(text, file.name.replace(/\.m3u8?$/i, ""));
          resolve(pl.tracks.length > 0 ? [pl] : []);
          return;
        }
        try {
          const parsed: unknown = JSON.parse(text);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const imported: SavedPlaylist[] = [];
          for (const item of list) {
            if (typeof item !== "object" || item === null) continue;
            const rec = item as Record<string, unknown>;
            const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : "Imported Playlist";
            const rawTracks = Array.isArray(rec.tracks) ? rec.tracks : [];
            const tracks: PlaylistTrackItem[] = [];
            for (const rt of rawTracks) {
              if (typeof rt !== "object" || rt === null) continue;
              const tr = rt as Record<string, unknown>;
              const title = String(tr.title ?? tr.name ?? "").trim();
              const artist = Array.isArray(tr.artists)
                ? tr.artists.map((a) => String(a)).join(", ")
                : String(tr.artist ?? tr.subtitle ?? "Unknown Artist").trim();
              const duration = typeof tr.duration === "number" ? tr.duration : 0;
              if (title) tracks.push({ title, artist, duration });
            }
            if (tracks.length > 0) {
              imported.push({
                id: typeof rec.id === "string" && rec.id ? rec.id : `file_${Date.now().toString(36)}_${imported.length}`,
                name,
                source: "file",
                tracks,
              });
            }
          }
          resolve(imported);
        } catch {
          resolve([]);
        }
      });
    });
    input.click();
  });
}
