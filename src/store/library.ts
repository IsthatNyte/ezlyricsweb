import { readId3TagsFromFile } from "./id3";
import { readOpfsFile, readOpfsText, requestPersistentStorage, writeOpfsFile } from "./opfs";

export interface LocalTrack {
  readonly id: string;
  readonly fileName: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly duration: number;
  readonly lrcFileName?: string;
  readonly coverFileName?: string;
  readonly coverUrl?: string;
}

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".ogg", ".opus", ".wav", ".flac", ".aac", ".webm"]);
const INDEX_DIR = "meta";
const INDEX_FILE = "library.json";
const AUDIO_DIR = "audio";
const LYRICS_DIR = "lrc";
const COVERS_DIR = "covers";

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
}

function getExt(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

function getBaseName(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(0, idx) : name;
}

function parseArtistTitle(fileName: string): { artist: string; title: string } {
  const base = getBaseName(fileName).replace(/^\d{1,3}[\s._-]+/, "").trim();
  const dashIdx = base.indexOf(" - ");
  if (dashIdx > 0) {
    const artist = base.slice(0, dashIdx).trim();
    const title = base.slice(dashIdx + 3).trim();
    if (artist && title) {
      return { artist, title };
    }
  }
  return { artist: "Unknown Artist", title: base || fileName };
}

function probeAudioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const probe = new Audio();
    probe.preload = "metadata";
    const done = (val: number): void => {
      URL.revokeObjectURL(url);
      probe.src = "";
      resolve(val);
    };
    const timer = window.setTimeout(() => done(0), 2500);
    probe.addEventListener("loadedmetadata", () => {
      window.clearTimeout(timer);
      const d = Number.isFinite(probe.duration) ? Math.round(probe.duration * 100) / 100 : 0;
      done(d);
    });
    probe.addEventListener("error", () => {
      window.clearTimeout(timer);
      done(0);
    });
    probe.src = url;
  });
}

async function collectFilesFromDir(dir: FileSystemDirectoryHandle, out: File[]): Promise<void> {
  const iter = (dir as FileSystemDirectoryHandle & {
    values(): AsyncIterableIterator<FileSystemHandle>;
  }).values();
  for await (const entry of iter) {
    if (entry.kind === "file") {
      const fh = entry as FileSystemFileHandle;
      const ext = getExt(entry.name);
      if (AUDIO_EXTENSIONS.has(ext) || ext === ".lrc") {
        out.push(await fh.getFile());
      }
    } else if (entry.kind === "directory") {
      await collectFilesFromDir(entry as FileSystemDirectoryHandle, out);
    }
  }
}

function pickFilesWithInput(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "audio/*,.lrc";
    input.setAttribute("webkitdirectory", "");
    input.addEventListener("change", () => {
      const list = input.files ? Array.from(input.files) : [];
      resolve(list);
    });
    input.click();
  });
}

function makeTrackId(artist: string, title: string, fileName: string): string {
  const raw = `${artist.toLowerCase()}::${title.toLowerCase()}::${fileName.toLowerCase()}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `trk_${(h >>> 0).toString(16)}`;
}

export async function loadLibraryIndex(): Promise<LocalTrack[]> {
  const raw = await readOpfsText(INDEX_DIR, INDEX_FILE);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is LocalTrack => {
      return typeof x === "object" && x !== null && "id" in x && "fileName" in x && "title" in x;
    });
  } catch {
    return [];
  }
}

export async function saveLibraryIndex(tracks: readonly LocalTrack[]): Promise<void> {
  await writeOpfsFile(INDEX_DIR, INDEX_FILE, JSON.stringify(tracks));
}

export async function importLocalMusicFolder(
  onProgress?: (imported: number, total: number) => void
): Promise<LocalTrack[]> {
  await requestPersistentStorage();

  const win = window as DirectoryPickerWindow;
  let pickedFiles: File[] = [];

  if (typeof win.showDirectoryPicker === "function") {
    try {
      const dirHandle = await win.showDirectoryPicker({ mode: "read" });
      await collectFilesFromDir(dirHandle, pickedFiles);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return loadLibraryIndex();
      }
      pickedFiles = await pickFilesWithInput();
    }
  } else {
    pickedFiles = await pickFilesWithInput();
  }

  const audioFiles = pickedFiles.filter((f) => AUDIO_EXTENSIONS.has(getExt(f.name)));
  const lrcMap = new Map<string, File>();
  for (const f of pickedFiles) {
    if (getExt(f.name) === ".lrc") {
      lrcMap.set(getBaseName(f.name).toLowerCase(), f);
    }
  }

  const existing = await loadLibraryIndex();
  const byId = new Map<string, LocalTrack>();
  for (const t of existing) {
    byId.set(t.id, t);
  }

  let doneCount = 0;
  for (const file of audioFiles) {
    const fallbackMeta = parseArtistTitle(file.name);
    const id3 = await readId3TagsFromFile(file);
    const title = id3.title ?? fallbackMeta.title;
    const artist = id3.artist ?? fallbackMeta.artist;
    const album = id3.album ?? "";
    const id = makeTrackId(artist, title, file.name);
    const safeAudioName = `${id}${getExt(file.name)}`;

    await writeOpfsFile(AUDIO_DIR, safeAudioName, file);

    let lrcFileName: string | undefined;
    const matchedLrc = lrcMap.get(getBaseName(file.name).toLowerCase());
    if (matchedLrc) {
      lrcFileName = `${id}.lrc`;
      await writeOpfsFile(LYRICS_DIR, lrcFileName, matchedLrc);
    }

    let coverFileName: string | undefined;
    if (id3.coverBlob) {
      coverFileName = `${id}.img`;
      await writeOpfsFile(COVERS_DIR, coverFileName, id3.coverBlob);
    }

    const duration = await probeAudioDuration(file);
    const track: LocalTrack = {
      id,
      fileName: safeAudioName,
      title,
      artist,
      album,
      duration,
      ...(lrcFileName ? { lrcFileName } : {}),
      ...(coverFileName ? { coverFileName } : {}),
    };

    byId.set(id, track);
    doneCount++;
    onProgress?.(doneCount, audioFiles.length);
  }

  const merged = Array.from(byId.values()).sort((a, b) => a.title.localeCompare(b.title));
  await saveLibraryIndex(merged);
  return merged;
}

export async function getLocalAudioFile(track: LocalTrack): Promise<File | null> {
  return readOpfsFile(AUDIO_DIR, track.fileName);
}

export async function getLocalLrcText(track: LocalTrack): Promise<string | null> {
  if (!track.lrcFileName) return null;
  return readOpfsText(LYRICS_DIR, track.lrcFileName);
}

export async function getLocalCoverBlobUrl(track: LocalTrack): Promise<string | null> {
  if (!track.coverFileName) return null;
  const file = await readOpfsFile(COVERS_DIR, track.coverFileName);
  if (!file) return null;
  return URL.createObjectURL(file);
}

export async function updateTrackMetadata(
  trackId: string,
  patch: { readonly title?: string; readonly artist?: string; readonly album?: string; readonly coverUrl?: string }
): Promise<LocalTrack[]> {
  const tracks = await loadLibraryIndex();
  const updated = tracks.map((t) => {
    if (t.id !== trackId) return t;
    const next: LocalTrack = {
      ...t,
      title: patch.title ?? t.title,
      artist: patch.artist ?? t.artist,
      album: patch.album ?? t.album,
    };
    if (patch.coverUrl) {
      return { ...next, coverUrl: patch.coverUrl };
    }
    return next;
  });
  await saveLibraryIndex(updated);
  return updated;
}
