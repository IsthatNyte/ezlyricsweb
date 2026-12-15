import { createAudioEngine } from "../audio";
import { resolveLyrics } from "../lyrics/resolver";
import { createWindowModeController } from "../pwa/windowMode";
import {
  buildWorkerCoverUrl,
  fetchR2Library,
  fetchSnapshotManifest,
  fetchWorkerImportPlaylist,
  fetchWorkerItunesSearch,
  fetchWorkerStream,
  type ItunesSearchResult,
  type R2TrackItem,
  type SnapshotManifestEntry,
} from "../net/api";
import {
  getLocalAudioFile,
  getLocalCoverBlobUrl,
  getLocalLrcText,
  importLocalMusicFolder,
  loadLibraryIndex,
  updateTrackMetadata,
  type LocalTrack,
} from "../store/library";
import { getStorageQuota } from "../store/opfs";
import {
  exportAllPlaylistsAsJson,
  exportPlaylistAsJson,
  exportPlaylistAsM3u,
  importPlaylistFromFile,
  loadSavedPlaylists,
  upsertPlaylist,
  type PlaylistTrackItem,
  type SavedPlaylist,
} from "../store/playlists";
import { loadSettings, saveSetting, type AppSettings } from "../store/settings";
import { createCoverPulse } from "./coverPulse";
import { createGridEditor } from "./editMode";
import { createLyricsRenderer } from "./lyricsRenderer";
import { createModalsManager } from "./modals";
import { createPopoutMiniplayer } from "./popoutMini";
import { createWaveVisualizer } from "./visualizer";

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? "0" : ""}${rem}`;
}

function extractDominantColorFromImage(img: HTMLImageElement): string | null {
  try {
    const c = document.createElement("canvas");
    c.width = 24;
    c.height = 24;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    let bestR = 212;
    let bestG = 163;
    let bestB = 89;
    let bestScore = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lum > 0.16 && lum < 0.86) {
        const score = sat * 2.1 + (1 - Math.abs(lum - 0.54));
        if (score > bestScore) {
          bestScore = score;
          bestR = r;
          bestG = g;
          bestB = b;
        }
      }
    }
    return `#${bestR.toString(16).padStart(2, "0")}${bestG.toString(16).padStart(2, "0")}${bestB.toString(16).padStart(2, "0")}`;
  } catch {
    return null;
  }
}

export function initAppController(): void {
  const appEl = document.getElementById("app");
  const ambientCover = document.getElementById("ambientCover");
  const coverWrap = document.getElementById("coverWrap");
  const coverStage = document.getElementById("coverStage");
  const coverGlare = document.getElementById("coverGlare");
  const coverImg = document.getElementById("coverImg") as HTMLImageElement | null;
  const cdCaseDiscArt = document.getElementById("cdCaseDiscArt");
  const lyricsColumn = document.getElementById("lyricsColumn");
  const secretBar = document.getElementById("secretBar");
  const recentPopup = document.getElementById("recentPopup");
  const recentList = document.getElementById("recentList");
  const controlsCarousel = document.getElementById("controlsCarousel");
  const controlsPageMain = document.getElementById("controlsPageMain");
  const controlsPageExtras = document.getElementById("controlsPageExtras");
  const trackTitle = document.getElementById("trackTitle");
  const trackArtist = document.getElementById("trackArtist");
  const timeCurrent = document.getElementById("timeCurrent");
  const timeDuration = document.getElementById("timeDuration");
  const waveCanvas = document.getElementById("waveCanvas") as HTMLCanvasElement | null;
  const lyricsScroller = document.getElementById("lyricsScroller");
  const btnPlay = document.getElementById("btnPlay");
  const btnPrev = document.getElementById("btnPrev");
  const btnNext = document.getElementById("btnNext");
  const btnLoop = document.getElementById("btnLoop");
  const btnShuffle = document.getElementById("btnShuffle");
  const btnQueue = document.getElementById("btnQueue");
  const toastEl = document.getElementById("ezToast");

  if (!appEl || !coverWrap || !coverStage || !waveCanvas || !lyricsScroller) {
    return;
  }

  let settings: AppSettings = loadSettings();
  let activeAccentColor = settings.accentColor;
  let library: LocalTrack[] = [];
  let r2Library: readonly R2TrackItem[] = [];
  let r2Configured = false;
  let savedPlaylists: SavedPlaylist[] = [];
  let snapshots: readonly SnapshotManifestEntry[] = [];
  let recentItems: PlaylistTrackItem[] = [];
  let activeQueue: PlaylistTrackItem[] = [];
  let queueIndex = -1;
  let activeTrack: LocalTrack | null = null;
  let activeCoverUrl = "./icons/logo_white_pure.png";
  let currentCoverBlobUrl: string | null = null;
  let hasAudioLoaded = false;
  let normEnabled = true;
  let loadToken = 0;

  function showToast(msg: string): void {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    window.setTimeout(() => toastEl.classList.remove("show"), 2600);
  }

  function setCoverArtwork(url: string | undefined): void {
    if (!coverImg) return;
    if (url && url.trim().length > 0) {
      activeCoverUrl = url;
      if (!/^https?:\/\//i.test(url)) {
        coverImg.crossOrigin = "anonymous";
      } else {
        coverImg.removeAttribute("crossorigin");
      }
      coverImg.src = url;
      coverImg.classList.remove("is-placeholder");
      coverImg.onerror = () => {
        activeCoverUrl = "./icons/logo_white_pure.png";
        coverImg.src = "./icons/logo_white_pure.png";
        coverImg.classList.add("is-placeholder");
        if (cdCaseDiscArt) cdCaseDiscArt.style.backgroundImage = "none";
        if (ambientCover) {
          ambientCover.style.backgroundImage = "none";
          ambientCover.classList.remove("has-art");
        }
      };
      coverImg.onload = () => {
        if (cdCaseDiscArt) cdCaseDiscArt.style.backgroundImage = `url("${url}")`;
        if (ambientCover) {
          ambientCover.style.backgroundImage = `url("${url}")`;
          ambientCover.classList.add("has-art");
        }
        const dom = extractDominantColorFromImage(coverImg);
        if (dom && settings.autoCoverColor) {
          activeAccentColor = dom;
          document.documentElement.style.setProperty("--ui-accent", dom);
          syncPopout();
        }
      };
    } else {
      activeCoverUrl = "./icons/logo_white_pure.png";
      coverImg.src = "./icons/logo_white_pure.png";
      coverImg.classList.add("is-placeholder");
      if (cdCaseDiscArt) cdCaseDiscArt.style.backgroundImage = "none";
      if (ambientCover) {
        ambientCover.style.backgroundImage = "none";
        ambientCover.classList.remove("has-art");
      }
    }
  }

  function applySettingsToDom(): void {
    if (!settings.autoCoverColor) {
      activeAccentColor = settings.accentColor;
    }
    document.documentElement.style.setProperty("--ui-font", settings.fontFamily);
    document.documentElement.style.setProperty("--ui-accent", activeAccentColor);
    if (settings.fontSizePx !== 26) {
      document.documentElement.style.setProperty("--lyric-size", `${settings.fontSizePx}px`);
    }
    lyricsRenderer.setBlurFocus(settings.blurFocus);
    audio.setNormalization(settings.audioNorm);

    if (coverWrap) {
      coverWrap.classList.remove("var-cdcase", "var-vinyl3d", "var-disc", "var-circle", "var-minimal");
      coverWrap.classList.add(`var-${settings.coverStyle}`);
    }
    if (lyricsColumn) {
      lyricsColumn.classList.remove("var-centered", "var-cards", "var-neon", "var-minimal");
      lyricsColumn.classList.add(`var-${settings.lyricsStyle}`);
    }
    if (controlsCarousel) {
      controlsCarousel.classList.toggle("var-capsule", settings.controlsStyle === "capsule");
    }

    btnLoop?.classList.toggle("active", settings.loop);
    btnShuffle?.classList.toggle("active", settings.shuffle);
  }

  const audio = createAudioEngine();
  audio.setVolume(settings.volume);
  const jumpLyricBtn = document.getElementById("jumpLyricBtn");
  const lyricsRenderer = createLyricsRenderer(lyricsScroller, jumpLyricBtn);
  jumpLyricBtn?.addEventListener("click", () => lyricsRenderer.jumpToCurrent());
  const visualizer = createWaveVisualizer(waveCanvas, (ratio) => {
    const dur = audio.getDuration();
    if (dur > 0) audio.seek(ratio * dur);
  });
  const coverPulse = createCoverPulse(coverWrap, coverStage, coverGlare);
  const gridEditor = createGridEditor(appEl, showToast, () => visualizer.resize());
  const windowMode = createWindowModeController(() => visualizer.resize());

  function syncPopout(): void {
    popoutMini.update({
      title: trackTitle?.textContent ?? "EZ Lyrics",
      artist: trackArtist?.textContent ?? "",
      coverUrl: activeCoverUrl,
      playing: audio.isPlaying(),
      accentColor:
        getComputedStyle(document.documentElement).getPropertyValue("--ui-accent").trim() ||
        settings.accentColor,
    });
  }

  function recordRecent(item: PlaylistTrackItem): void {
    recentItems = [
      item,
      ...recentItems.filter(
        (x) => !(x.title.toLowerCase() === item.title.toLowerCase() && x.artist.toLowerCase() === item.artist.toLowerCase())
      ),
    ].slice(0, 14);
    if (recentPopup?.classList.contains("open")) renderRecentSongs();
  }

  function renderRecentSongs(): void {
    if (!recentList) return;
    recentList.innerHTML = "";
    if (recentItems.length === 0) {
      recentList.innerHTML = '<div class="modal-empty">No recent tracks played yet.</div>';
      return;
    }
    for (const item of recentItems) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "modal-row";
      btn.innerHTML = `
        <span class="row-meta">
          <span class="row-title"></span>
          <span class="row-sub"></span>
        </span>
        <span class="row-pill">Play</span>
      `;
      const tEl = btn.querySelector(".row-title");
      const aEl = btn.querySelector(".row-sub");
      if (tEl) tEl.textContent = item.title;
      if (aEl) aEl.textContent = item.artist;
      btn.addEventListener("click", () => {
        recentPopup?.classList.remove("open");
        void playAnyTrack(item);
      });
      recentList.appendChild(btn);
    }
  }

  async function playLocalTrack(track: LocalTrack, index: number): Promise<void> {
    const token = ++loadToken;
    activeTrack = track;
    activeQueue = library.map((t) => ({ title: t.title, artist: t.artist, duration: t.duration }));
    queueIndex = index;
    recordRecent({ title: track.title, artist: track.artist, duration: track.duration });

    if (trackTitle) trackTitle.textContent = track.title;
    if (trackArtist) trackArtist.textContent = track.artist;

    if (currentCoverBlobUrl) {
      URL.revokeObjectURL(currentCoverBlobUrl);
      currentCoverBlobUrl = null;
    }
    const embeddedCover = await getLocalCoverBlobUrl(track);
    if (token !== loadToken) return;
    if (embeddedCover) {
      currentCoverBlobUrl = embeddedCover;
      setCoverArtwork(embeddedCover);
    } else {
      setCoverArtwork(buildWorkerCoverUrl(track.artist, track.title));
    }

    const file = await getLocalAudioFile(track);
    if (token !== loadToken) return;

    if (file) {
      hasAudioLoaded = true;
      await audio.loadSource(file, {
        title: track.title,
        artist: track.artist,
        album: track.album,
        ...(embeddedCover ? { artworkUrl: embeddedCover } : {}),
      });
      await audio.play().catch(() => showToast("Click Play to start audio"));
    } else {
      hasAudioLoaded = false;
    }

    syncPopout();

    const localLrc = await getLocalLrcText(track);
    const doc = await resolveLyrics(track.artist, track.title, track.duration, localLrc, (upgraded) => {
      if (token === loadToken) {
        lyricsRenderer.setLyrics(upgraded.lines, (sec) => audio.seek(sec));
        windowMode.applyAutoForLyrics(upgraded.lines.length > 0);
      }
    });
    if (token !== loadToken) return;
    lyricsRenderer.setLyrics(doc.lines, (sec) => audio.seek(sec));
    windowMode.applyAutoForLyrics(doc.lines.length > 0);
  }

  async function playR2Track(track: R2TrackItem, index: number): Promise<void> {
    const token = ++loadToken;
    activeTrack = null;
    activeQueue = r2Library.map((t) => ({ title: t.title, artist: t.artist, duration: 0 }));
    queueIndex = index;
    recordRecent({ title: track.title, artist: track.artist, duration: 0 });

    if (trackTitle) trackTitle.textContent = track.title;
    if (trackArtist) trackArtist.textContent = track.artist || "R2 Cloud";
    const coverUrl = buildWorkerCoverUrl(track.artist, track.title);
    setCoverArtwork(coverUrl);

    hasAudioLoaded = true;
    await audio.loadSource(track.streamUrl, {
      title: track.title,
      artist: track.artist || "R2 Cloud",
      artworkUrl: coverUrl,
    });
    await audio.play().catch(() => showToast("Click Play to start audio"));
    syncPopout();

    const doc = await resolveLyrics(track.artist, track.title, 0, null, (upgraded) => {
      if (token === loadToken) {
        lyricsRenderer.setLyrics(upgraded.lines, (sec) => audio.seek(sec));
        windowMode.applyAutoForLyrics(upgraded.lines.length > 0);
      }
    });
    if (token !== loadToken) return;
    lyricsRenderer.setLyrics(doc.lines, (sec) => audio.seek(sec));
    windowMode.applyAutoForLyrics(doc.lines.length > 0);
  }

  async function playAnyTrack(item: PlaylistTrackItem): Promise<void> {
    // Tier 1: Check local OPFS library first (100% offline!)
    const localIdx = library.findIndex(
      (t) =>
        t.title.toLowerCase() === item.title.toLowerCase() &&
        (item.artist.length === 0 || t.artist.toLowerCase().includes(item.artist.split(",")[0]?.toLowerCase() ?? ""))
    );
    if (localIdx >= 0) {
      const localTrack = library[localIdx];
      if (localTrack) {
        await playLocalTrack(localTrack, localIdx);
        return;
      }
    }

    // Tier 2: Check Cloudflare R2 bucket library for full-length song
    const mainArtist = (item.artist.split(",")[0] ?? "").trim().toLowerCase();
    const wantTitle = item.title.trim().toLowerCase();
    const r2Idx = r2Library.findIndex((t) => {
      const tTitle = t.title.toLowerCase();
      const tArtist = t.artist.toLowerCase();
      const titleHit = tTitle === wantTitle || tTitle.includes(wantTitle) || wantTitle.includes(tTitle);
      if (!titleHit) return false;
      if (!mainArtist || !tArtist) return true;
      return tArtist.includes(mainArtist) || mainArtist.includes(tArtist);
    });
    if (r2Idx >= 0) {
      const r2Track = r2Library[r2Idx];
      if (r2Track) {
        await playR2Track(r2Track, r2Idx);
        return;
      }
    }

    // Tier 2: Resolve third-party audio stream & cover strictly through Cloudflare Worker (/api/*)
    const token = ++loadToken;
    activeTrack = null;
    recordRecent(item);

    if (trackTitle) trackTitle.textContent = item.title;
    if (trackArtist) trackArtist.textContent = item.artist;
    setCoverArtwork(buildWorkerCoverUrl(item.artist, item.title));
    showToast(`Loading ${item.title}...`);

    const [streamRes, lyricsDoc] = await Promise.all([
      fetchWorkerStream(item.artist, item.title, settings.directFallback),
      resolveLyrics(item.artist, item.title, item.duration, null, (upgraded) => {
        if (token === loadToken) lyricsRenderer.setLyrics(upgraded.lines, (sec) => audio.seek(sec));
      }),
    ]);

    if (token !== loadToken) return;
    lyricsRenderer.setLyrics(lyricsDoc.lines, (sec) => audio.seek(sec));
    windowMode.applyAutoForLyrics(lyricsDoc.lines.length > 0);

    if (streamRes && streamRes.ok && streamRes.streamUrl) {
      hasAudioLoaded = true;
      if (streamRes.coverUrl) setCoverArtwork(streamRes.coverUrl);
      await audio.loadSource(streamRes.streamUrl, {
        title: item.title,
        artist: item.artist,
        artworkUrl: streamRes.coverUrl ?? buildWorkerCoverUrl(item.artist, item.title),
      });
      await audio.play().catch(() => showToast("Click Play to start audio"));
      syncPopout();
    } else {
      hasAudioLoaded = false;
      syncPopout();
      showToast(
        settings.directFallback
          ? "No full-track audio found (load local Folder or Cloudflare R2)"
          : "No Worker full-track stream (enable Direct Fallback in Theme Studio for full YouTube playback)"
      );
    }
  }

  function playNext(): void {
    if (activeQueue.length === 0) return;
    let nextIdx: number;
    if (settings.shuffle && activeQueue.length > 1) {
      nextIdx = Math.floor(Math.random() * activeQueue.length);
      if (nextIdx === queueIndex) nextIdx = (queueIndex + 1) % activeQueue.length;
    } else {
      nextIdx = (queueIndex + 1) % activeQueue.length;
    }
    queueIndex = nextIdx;
    const nextItem = activeQueue[nextIdx];
    if (nextItem) void playAnyTrack(nextItem);
  }

  function playPrev(): void {
    if (audio.getTime() > 3) {
      audio.seek(0);
      return;
    }
    if (activeQueue.length === 0) return;
    queueIndex = (queueIndex - 1 + activeQueue.length) % activeQueue.length;
    const prevItem = activeQueue[queueIndex];
    if (prevItem) void playAnyTrack(prevItem);
  }

  async function handlePlayOrPrompt(): Promise<void> {
    if (hasAudioLoaded) {
      await audio.togglePlay().catch(() => {});
      return;
    }
    const curItem = activeQueue[queueIndex];
    if (curItem) {
      await playAnyTrack(curItem);
      return;
    }
    if (library.length > 0) {
      const first = library[0];
      if (first) await playLocalTrack(first, 0);
      return;
    }
    showToast("Click Folder to load local songs, or deploy to Cloudflare Pages for Worker streaming");
  }

  const popoutMini = createPopoutMiniplayer({
    onTogglePlay: () => void handlePlayOrPrompt(),
    onPrev: playPrev,
    onNext: playNext,
  });

  applySettingsToDom();
  audio.setMediaHandlers({ onNext: playNext, onPrev: playPrev });

  audio.onStateChange((st) => {
    document.body.classList.toggle("is-playing", st.playing);
    if (timeDuration) timeDuration.textContent = formatTime(st.duration);
    syncPopout();
  });

  audio.onEnded(() => {
    if (settings.loop) {
      audio.seek(0);
      void audio.play();
      return;
    }
    playNext();
  });

  async function handleImportFolder(): Promise<void> {
    showToast("Choose a local folder with MP3, M4A, WAV, or FLAC files...");
    try {
      library = await importLocalMusicFolder((done, total) => showToast(`Imported ${done}/${total} tracks`));
      modals.renderLibrary(library, r2Library, r2Configured, savedPlaylists, snapshots);
      const q = await getStorageQuota();
      modals.renderQuota(q.usageBytes, q.quotaBytes);
      showToast(`Library ready: ${library.length} tracks`);
      if (library.length > 0) {
        const first = library[0];
        if (first) void playLocalTrack(first, 0);
      }
    } catch {
      showToast("Folder import cancelled");
    }
  }

  const modals = createModalsManager(appEl, settings, {
    onPlayLocal: (track, idx) => void playLocalTrack(track, idx),
    onPlayR2: (track, idx) => void playR2Track(track, idx),
    onPlayPlaylistTrack: (tracks, idx) => {
      activeQueue = [...tracks];
      queueIndex = idx;
      const item = activeQueue[idx];
      if (item) void playAnyTrack(item);
    },
    onViewSnapshot: (entry) => {
      const item: PlaylistTrackItem = {
        title: entry.title,
        artist: entry.artist,
        duration: entry.duration,
      };
      activeQueue = snapshots.map((s) => ({ title: s.title, artist: s.artist, duration: s.duration }));
      queueIndex = snapshots.findIndex((s) => s.hash === entry.hash);
      void playAnyTrack(item);
    },
    onSearchRemote: (query) => fetchWorkerItunesSearch(query, settings.directFallback),
    onPlaySearchResult: (item: ItunesSearchResult) => {
      const tr: PlaylistTrackItem = {
        title: item.trackName,
        artist: item.artistName,
        duration: item.durationSec,
      };
      activeQueue = [tr];
      queueIndex = 0;
      void playAnyTrack(tr);
    },
    onApplyTagFix: (item: ItunesSearchResult) => {
      if (!activeTrack) {
        showToast("Play a local track first to apply tag fix");
        return;
      }
      const targetId = activeTrack.id;
      void updateTrackMetadata(targetId, {
        title: item.trackName,
        artist: item.artistName,
        album: item.collectionName,
      }).then((updated) => {
        library = updated;
        modals.renderLibrary(library, r2Library, r2Configured, savedPlaylists, snapshots);
        const refreshed = library.find((t) => t.id === targetId);
        if (refreshed) {
          activeTrack = refreshed;
          if (trackTitle) trackTitle.textContent = refreshed.title;
          if (trackArtist) trackArtist.textContent = refreshed.artist;
          void resolveLyrics(refreshed.artist, refreshed.title, refreshed.duration, null).then((doc) => {
            lyricsRenderer.setLyrics(doc.lines, (sec) => audio.seek(sec));
          });
        }
        showToast("Track tags updated");
      });
    },
    onImportFolder: () => void handleImportFolder(),
    onImportPlaylistUrl: async (url: string) => {
      const res = await fetchWorkerImportPlaylist(url);
      if (res.ok && res.id && res.name && res.tracks && res.tracks.length > 0) {
        const pl: SavedPlaylist = {
          id: res.id,
          name: res.name,
          source: res.source ?? "spotify",
          tracks: res.tracks,
        };
        savedPlaylists = await upsertPlaylist(pl);
        modals.renderLibrary(library, r2Library, r2Configured, savedPlaylists, snapshots);
        showToast(`Imported "${pl.name}" (${pl.tracks.length} tracks)`);
      } else {
        showToast(res.error ?? "Playlist import failed");
      }
    },
    onImportPlaylistFile: async () => {
      const imported = await importPlaylistFromFile();
      if (imported.length === 0) {
        showToast("No valid tracks in selected file");
        return;
      }
      for (const pl of imported) {
        savedPlaylists = await upsertPlaylist(pl);
      }
      modals.renderLibrary(library, r2Library, r2Configured, savedPlaylists, snapshots);
      showToast(`Imported ${imported.length} playlist(s)`);
    },
    onExportPlaylistJson: (pl) => {
      exportPlaylistAsJson(pl);
      showToast(`Exported "${pl.name}.json"`);
    },
    onExportPlaylistM3u: (pl) => {
      exportPlaylistAsM3u(pl);
      showToast(`Exported "${pl.name}.m3u"`);
    },
    onExportAllPlaylists: () => {
      if (savedPlaylists.length === 0) {
        showToast("No playlists to export yet");
        return;
      }
      exportAllPlaylistsAsJson(savedPlaylists);
      showToast("Exported all playlists as JSON");
    },
    onExportPreset: (): string => {
      const code = JSON.stringify({
        coverStyle: settings.coverStyle,
        lyricsStyle: settings.lyricsStyle,
        controlsStyle: settings.controlsStyle,
        visualizerStyle: settings.visualizerStyle,
        fontFamily: settings.fontFamily,
        fontSizePx: settings.fontSizePx,
        accentColor: settings.accentColor,
        autoCoverColor: settings.autoCoverColor,
        blurFocus: settings.blurFocus,
      });
      showToast("Preset copied to clipboard");
      return code;
    },
    onImportPreset: (rawJson: string): boolean => {
      try {
        const parsed = JSON.parse(rawJson) as Partial<AppSettings>;
        const next: AppSettings = {
          ...settings,
          ...(typeof parsed.coverStyle === "string" ? { coverStyle: parsed.coverStyle } : {}),
          ...(typeof parsed.lyricsStyle === "string" ? { lyricsStyle: parsed.lyricsStyle } : {}),
          ...(typeof parsed.controlsStyle === "string" ? { controlsStyle: parsed.controlsStyle } : {}),
          ...(typeof parsed.visualizerStyle === "string" ? { visualizerStyle: parsed.visualizerStyle } : {}),
          ...(typeof parsed.fontFamily === "string" ? { fontFamily: parsed.fontFamily } : {}),
          ...(typeof parsed.fontSizePx === "number" ? { fontSizePx: parsed.fontSizePx } : {}),
          ...(typeof parsed.accentColor === "string" ? { accentColor: parsed.accentColor } : {}),
          ...(typeof parsed.autoCoverColor === "boolean" ? { autoCoverColor: parsed.autoCoverColor } : {}),
          ...(typeof parsed.blurFocus === "boolean" ? { blurFocus: parsed.blurFocus } : {}),
        };
        settings = next;
        for (const [k, v] of Object.entries(parsed)) {
          saveSetting(k as keyof AppSettings, v as AppSettings[keyof AppSettings]);
        }
        applySettingsToDom();
        showToast("Preset applied");
        return true;
      } catch {
        showToast("Invalid preset JSON");
        return false;
      }
    },
    onSettingChange: (key, value) => {
      settings = { ...settings, [key]: value };
      saveSetting(key, value);
      applySettingsToDom();
    },
  });

  // 5-Button Secret Bar Wiring
  document.getElementById("logoSecretBtn")?.addEventListener("click", () => secretBar?.classList.toggle("open"));

  const secretEditBtn = document.getElementById("secretEditBtn");
  const secretRemoveBtn = document.getElementById("secretRemoveBtn");
  const secretAddBtn = document.getElementById("secretAddBtn");

  secretEditBtn?.addEventListener("click", () => {
    const active = gridEditor.toggleEditMode();
    secretEditBtn.classList.toggle("active", active);
    secretRemoveBtn?.classList.remove("active");
  });
  secretAddBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    gridEditor.toggleAddDropdown(secretAddBtn);
  });
  secretRemoveBtn?.addEventListener("click", () => {
    const active = gridEditor.toggleRemoveMode();
    secretRemoveBtn.classList.toggle("active", active);
    secretEditBtn?.classList.remove("active");
  });
  document.getElementById("secretRecentBtn")?.addEventListener("click", () => {
    renderRecentSongs();
    recentPopup?.classList.toggle("open");
  });
  document.getElementById("closeRecentBtn")?.addEventListener("click", () => recentPopup?.classList.remove("open"));
  document.getElementById("secretStudioBtn")?.addEventListener("click", () => {
    modals.toggleStudio();
    void getStorageQuota().then((q) => modals.renderQuota(q.usageBytes, q.quotaBytes));
  });

  // Topbar Buttons
  document.getElementById("btnPickFolder")?.addEventListener("click", () => void handleImportFolder());
  document.getElementById("btnSearch")?.addEventListener("click", () => modals.toggleSearch());
  document.getElementById("btnPlaylists")?.addEventListener("click", () => modals.toggleLibrary());
  btnQueue?.addEventListener("click", () => modals.toggleLibrary());

  const openPopout = (): void => {
    void popoutMini.open({
      title: trackTitle?.textContent ?? "EZ Lyrics",
      artist: trackArtist?.textContent ?? "",
      coverUrl: activeCoverUrl,
      playing: audio.isPlaying(),
      accentColor:
        getComputedStyle(document.documentElement).getPropertyValue("--ui-accent").trim() ||
        settings.accentColor,
    });
  };
  document.getElementById("btnLayoutMode")?.addEventListener("click", () => {
    const next = windowMode.toggleCompact();
    showToast(next === "compact" ? "Compact View (380x620)" : "Expanded Lyrics View (960x580)");
  });
  document.getElementById("btnMiniMode")?.addEventListener("click", () => {
    const next = windowMode.toggleMini();
    showToast(next === "mini" ? "Mini Bar Mode (360x136)" : "Restored View");
  });
  document.getElementById("btnPopoutTop")?.addEventListener("click", openPopout);
  document.getElementById("extraPopoutBtn")?.addEventListener("click", openPopout);
  document.getElementById("btnFullscreen")?.addEventListener("click", () => {
    if (!document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => {});
    else void document.exitFullscreen().catch(() => {});
  });

  // Controls Carousel
  let showingExtras = false;
  const toggleCarouselPage = (): void => {
    showingExtras = !showingExtras;
    controlsPageMain?.classList.toggle("active", !showingExtras);
    controlsPageExtras?.classList.toggle("active", showingExtras);
    controlsCarousel?.classList.toggle("show-extras", showingExtras);
  };
  document.getElementById("carouselPrev")?.addEventListener("click", toggleCarouselPage);
  document.getElementById("carouselNext")?.addEventListener("click", toggleCarouselPage);

  // Page 2 Extra Controls
  document.getElementById("extraBlurBtn")?.addEventListener("click", () => {
    settings = { ...settings, blurFocus: !settings.blurFocus };
    saveSetting("blurFocus", settings.blurFocus);
    applySettingsToDom();
    showToast(settings.blurFocus ? "Depth Blur ON" : "Depth Blur OFF");
  });
  document.getElementById("extraAlignBtn")?.addEventListener("click", () => {
    const centered = lyricsColumn?.classList.toggle("lyrics-centered") ?? true;
    showToast(centered ? "Centered Lyrics" : "Left-Aligned Lyrics");
  });
  const coverStyles: readonly string[] = ["var-cdcase", "var-default", "var-disc"];
  let coverStyleIdx = 0;
  document.getElementById("extraCoverBtn")?.addEventListener("click", () => {
    coverWrap.classList.remove("var-cdcase", "var-default", "var-disc");
    coverStyleIdx = (coverStyleIdx + 1) % coverStyles.length;
    const nextStyle = coverStyles[coverStyleIdx] ?? "var-cdcase";
    coverWrap.classList.add(nextStyle);
    showToast(
      nextStyle === "var-cdcase"
        ? "CD Case Cover"
        : nextStyle === "var-disc"
          ? "Spinning Disc Cover"
          : "Clean Square Cover"
    );
  });
  const extraNormBtn = document.getElementById("extraNormBtn");
  extraNormBtn?.addEventListener("click", () => {
    normEnabled = !normEnabled;
    audio.setNormalization(normEnabled);
    extraNormBtn.classList.toggle("active", normEnabled);
    showToast(normEnabled ? "Audio Normalization ON" : "Audio Normalization OFF");
  });
  document.getElementById("extraShareBtn")?.addEventListener("click", () => {
    const activeLine = lyricsScroller.querySelector(".lyric-line.active")?.textContent?.trim() ?? "";
    const text = activeLine
      ? `"${activeLine}" - ${trackTitle?.textContent ?? ""} (${trackArtist?.textContent ?? ""})`
      : `${trackTitle?.textContent ?? ""} - ${trackArtist?.textContent ?? ""}`;
    void navigator.clipboard
      ?.writeText(text)
      .then(() => showToast("Copied to clipboard"))
      .catch(() => showToast("Clipboard unavailable"));
  });

  // Main Playback Controls
  btnPlay?.addEventListener("click", () => void handlePlayOrPrompt());
  btnNext?.addEventListener("click", playNext);
  btnPrev?.addEventListener("click", playPrev);
  btnLoop?.addEventListener("click", () => {
    settings = { ...settings, loop: !settings.loop };
    saveSetting("loop", settings.loop);
    applySettingsToDom();
  });
  btnShuffle?.addEventListener("click", () => {
    settings = { ...settings, shuffle: !settings.shuffle };
    saveSetting("shuffle", settings.shuffle);
    applySettingsToDom();
  });

  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (target && !target.closest(".add-part-dropdown, #secretAddBtn")) gridEditor.closeDropdown();
  });
  window.addEventListener("resize", () => visualizer.resize());

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      modals.closeAll();
      gridEditor.closeDropdown();
      recentPopup?.classList.remove("open");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      modals.toggleSearch();
      return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName.toLowerCase() ?? "";
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.code === "Space") {
      e.preventDefault();
      void handlePlayOrPrompt();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      audio.seek(audio.getTime() + 5);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      audio.seek(audio.getTime() - 5);
    }
  });

  // Boot offline library, R2 cloud library, saved playlists, and bundled snapshot manifest
  void Promise.all([
    loadLibraryIndex(),
    fetchR2Library(),
    loadSavedPlaylists(),
    fetchSnapshotManifest(),
    getStorageQuota(),
  ]).then(([lib, r2Res, pls, snap, quota]) => {
    library = lib;
    r2Library = r2Res.tracks;
    r2Configured = r2Res.configured;
    savedPlaylists = pls;
    snapshots = snap;
    modals.renderLibrary(library, r2Library, r2Configured, savedPlaylists, snapshots);
    modals.renderQuota(quota.usageBytes, quota.quotaBytes);

    if (library.length > 0) {
      const first = library[0];
      if (first) void playLocalTrack(first, 0);
    } else if (r2Library.length > 0) {
      const firstR2 = r2Library[0];
      if (firstR2) {
        activeQueue = r2Library.map((t) => ({ title: t.title, artist: t.artist, duration: 0 }));
        queueIndex = 0;
        if (trackTitle) trackTitle.textContent = firstR2.title;
        if (trackArtist) trackArtist.textContent = firstR2.artist || "R2 Cloud";
        setCoverArtwork(buildWorkerCoverUrl(firstR2.artist, firstR2.title));
        void resolveLyrics(firstR2.artist, firstR2.title, 0, null).then((doc) => {
          lyricsRenderer.setLyrics(doc.lines, (sec) => audio.seek(sec));
        });
      }
    } else if (snapshots.length > 0) {
      const firstSnap = snapshots[0];
      if (firstSnap) {
        activeQueue = snapshots.map((s) => ({ title: s.title, artist: s.artist, duration: s.duration }));
        queueIndex = 0;
        if (trackTitle) trackTitle.textContent = firstSnap.title;
        if (trackArtist) trackArtist.textContent = firstSnap.artist;
        setCoverArtwork(buildWorkerCoverUrl(firstSnap.artist, firstSnap.title));
        void resolveLyrics(firstSnap.artist, firstSnap.title, firstSnap.duration, null).then((doc) => {
          lyricsRenderer.setLyrics(doc.lines, (sec) => audio.seek(sec));
        });
      }
    }
  });

  // 60fps main animation loop
  let lastSec = -1;
  function frame(): void {
    if (document.hidden) {
      window.setTimeout(() => window.requestAnimationFrame(frame), 250);
      return;
    }
    const cur = audio.getTime();
    const dur = audio.getDuration();
    const playing = audio.isPlaying();
    const bands = audio.getFftBands();

    const secFloor = Math.floor(cur);
    if (secFloor !== lastSec) {
      lastSec = secFloor;
      if (timeCurrent) timeCurrent.textContent = formatTime(cur);
    }

    visualizer.draw(bands, dur > 0 ? cur / dur : 0, activeAccentColor, playing, settings.visualizerStyle);
    coverPulse.update(bands, playing);
    lyricsRenderer.update(cur);

    window.requestAnimationFrame(frame);
  }
  window.requestAnimationFrame(frame);
}
