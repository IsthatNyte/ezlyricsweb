import { createAudioEngine } from "../audio";
import { resolveLyrics } from "../lyrics/resolver";
import {
  fetchSnapshotManifest,
  fetchWorkerItunesSearch,
  type ItunesSearchResult,
  type SnapshotManifestEntry,
} from "../net/api";
import {
  getLocalAudioFile,
  getLocalLrcText,
  importLocalMusicFolder,
  loadLibraryIndex,
  updateTrackMetadata,
  type LocalTrack,
} from "../store/library";
import { getStorageQuota } from "../store/opfs";
import { loadSettings, saveSetting, type AppSettings } from "../store/settings";
import { createCoverPulse } from "./coverPulse";
import { createLyricsRenderer } from "./lyricsRenderer";
import { createModalsManager } from "./modals";
import { createWaveVisualizer } from "./visualizer";

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? "0" : ""}${rem}`;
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
  let library: LocalTrack[] = [];
  let snapshots: readonly SnapshotManifestEntry[] = [];
  let queueIndex = -1;
  let activeTrack: LocalTrack | null = null;
  let loadToken = 0;

  function showToast(msg: string): void {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    window.setTimeout(() => toastEl.classList.remove("show"), 2200);
  }

  function setCoverArtwork(url: string | undefined): void {
    if (!coverImg) return;
    if (url && url.trim().length > 0) {
      coverImg.src = url;
      coverImg.classList.remove("is-placeholder");
      if (cdCaseDiscArt) cdCaseDiscArt.style.backgroundImage = `url("${url}")`;
      if (ambientCover) {
        ambientCover.style.backgroundImage = `url("${url}")`;
        ambientCover.classList.add("has-art");
      }
    } else {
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
    document.documentElement.style.setProperty("--ui-font", settings.fontFamily);
    document.documentElement.style.setProperty("--ui-accent", settings.accentColor);
    if (settings.fontSizePx !== 26) {
      document.documentElement.style.setProperty("--lyric-size", `${settings.fontSizePx}px`);
    }
    lyricsRenderer.setBlurFocus(settings.blurFocus);
    btnLoop?.classList.toggle("active", settings.loop);
    btnShuffle?.classList.toggle("active", settings.shuffle);
  }

  const audio = createAudioEngine();
  audio.setVolume(settings.volume);

  const lyricsRenderer = createLyricsRenderer(lyricsScroller);
  const visualizer = createWaveVisualizer(waveCanvas, (ratio) => {
    const dur = audio.getDuration();
    if (dur > 0) audio.seek(ratio * dur);
  });
  const coverPulse = createCoverPulse(coverWrap, coverStage, coverGlare);

  applySettingsToDom();

  async function playLocalTrack(track: LocalTrack, index: number): Promise<void> {
    const token = ++loadToken;
    activeTrack = track;
    queueIndex = index;

    if (trackTitle) trackTitle.textContent = track.title;
    if (trackArtist) trackArtist.textContent = track.artist;
    setCoverArtwork(track.coverUrl);

    const file = await getLocalAudioFile(track);
    if (token !== loadToken) return;

    if (file) {
      await audio.loadSource(file, {
        title: track.title,
        artist: track.artist,
        album: track.album,
        ...(track.coverUrl ? { artworkUrl: track.coverUrl } : {}),
      });
      await audio.play().catch(() => {
        showToast("Tap Play to start audio");
      });
    } else {
      showToast("Local audio file missing from storage");
    }

    const localLrc = await getLocalLrcText(track);
    const doc = await resolveLyrics(track.artist, track.title, track.duration, localLrc, (upgraded) => {
      if (token === loadToken) {
        lyricsRenderer.setLyrics(upgraded.lines, (sec) => audio.seek(sec));
      }
    });
    if (token !== loadToken) return;
    lyricsRenderer.setLyrics(doc.lines, (sec) => audio.seek(sec));
  }

  async function viewSnapshotEntry(entry: SnapshotManifestEntry): Promise<void> {
    const token = ++loadToken;
    activeTrack = null;
    if (trackTitle) trackTitle.textContent = entry.title;
    if (trackArtist) trackArtist.textContent = `${entry.artist} (Snapshot)`;
    setCoverArtwork(undefined);

    const doc = await resolveLyrics(entry.artist, entry.title, entry.duration, null, (upgraded) => {
      if (token === loadToken) {
        lyricsRenderer.setLyrics(upgraded.lines, (sec) => audio.seek(sec));
      }
    });
    if (token !== loadToken) return;
    lyricsRenderer.setLyrics(doc.lines, (sec) => audio.seek(sec));
  }

  function playNext(): void {
    if (library.length === 0) return;
    let nextIdx: number;
    if (settings.shuffle && library.length > 1) {
      nextIdx = Math.floor(Math.random() * library.length);
      if (nextIdx === queueIndex) nextIdx = (queueIndex + 1) % library.length;
    } else {
      nextIdx = (queueIndex + 1) % library.length;
    }
    const nextTrack = library[nextIdx];
    if (nextTrack) void playLocalTrack(nextTrack, nextIdx);
  }

  function playPrev(): void {
    if (audio.getTime() > 3) {
      audio.seek(0);
      return;
    }
    if (library.length === 0) return;
    const prevIdx = (queueIndex - 1 + library.length) % library.length;
    const prevTrack = library[prevIdx];
    if (prevTrack) void playLocalTrack(prevTrack, prevIdx);
  }

  audio.setMediaHandlers({ onNext: playNext, onPrev: playPrev });

  audio.onStateChange((st) => {
    document.body.classList.toggle("is-playing", st.playing);
    if (timeDuration) timeDuration.textContent = formatTime(st.duration);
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
    showToast("Importing local music folder...");
    try {
      library = await importLocalMusicFolder((done, total) => {
        showToast(`Imported ${done}/${total} tracks`);
      });
      modals.renderLibrary(library, snapshots);
      const q = await getStorageQuota();
      modals.renderQuota(q.usageBytes, q.quotaBytes);
      showToast(`Library ready: ${library.length} tracks`);
      if (library.length > 0 && !activeTrack) {
        const first = library[0];
        if (first) void playLocalTrack(first, 0);
      }
    } catch {
      showToast("Folder import cancelled");
    }
  }

  const modals = createModalsManager(appEl, settings, {
    onPlayLocal: (track, idx) => {
      void playLocalTrack(track, idx);
    },
    onViewSnapshot: (entry) => {
      void viewSnapshotEntry(entry);
    },
    onSearchTags: (query) => fetchWorkerItunesSearch(query),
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
        modals.renderLibrary(library, snapshots);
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
    onPlayPreview: (item: ItunesSearchResult) => {
      if (!item.previewUrl) return;
      if (trackTitle) trackTitle.textContent = item.trackName;
      if (trackArtist) trackArtist.textContent = `${item.artistName} (30s Preview)`;
      void audio
        .loadSource(item.previewUrl, { title: item.trackName, artist: item.artistName })
        .then(() => audio.play())
        .catch(() => showToast("Preview unavailable offline"));
      void resolveLyrics(item.artistName, item.trackName, item.durationSec, null).then((doc) => {
        lyricsRenderer.setLyrics(doc.lines, (sec) => audio.seek(sec));
      });
    },
    onImportFolder: () => {
      void handleImportFolder();
    },
    onSettingChange: (key, value) => {
      settings = { ...settings, [key]: value };
      saveSetting(key, value);
      applySettingsToDom();
    },
  });

  document.getElementById("logoSecretBtn")?.addEventListener("click", () => {
    secretBar?.classList.toggle("open");
  });
  document.getElementById("secretStudioBtn")?.addEventListener("click", () => {
    modals.toggleStudio();
    void getStorageQuota().then((q) => modals.renderQuota(q.usageBytes, q.quotaBytes));
  });
  const coverStyles: readonly string[] = ["var-cdcase", "var-default", "var-disc"];
  let coverStyleIdx = 0;
  document.getElementById("secretCoverStyleBtn")?.addEventListener("click", () => {
    coverWrap.classList.remove("var-cdcase", "var-default", "var-disc");
    coverStyleIdx = (coverStyleIdx + 1) % coverStyles.length;
    const nextStyle = coverStyles[coverStyleIdx] ?? "var-cdcase";
    coverWrap.classList.add(nextStyle);
    showToast(nextStyle === "var-cdcase" ? "CD Case Cover" : nextStyle === "var-disc" ? "Spinning Disc Cover" : "Clean Square Cover");
  });
  document.getElementById("secretBlurBtn")?.addEventListener("click", () => {
    settings = { ...settings, blurFocus: !settings.blurFocus };
    saveSetting("blurFocus", settings.blurFocus);
    applySettingsToDom();
    showToast(settings.blurFocus ? "Depth Blur ON" : "Depth Blur OFF");
  });
  document.getElementById("secretAlignBtn")?.addEventListener("click", () => {
    const centered = lyricsColumn?.classList.toggle("lyrics-centered") ?? true;
    showToast(centered ? "Centered Lyrics" : "Left-Aligned Lyrics");
  });
  document.getElementById("secretFolderBtn")?.addEventListener("click", () => void handleImportFolder());

  document.getElementById("btnPickFolder")?.addEventListener("click", () => void handleImportFolder());
  document.getElementById("btnSearch")?.addEventListener("click", () => modals.toggleSearch());
  document.getElementById("btnPlaylists")?.addEventListener("click", () => modals.toggleLibrary());
  btnQueue?.addEventListener("click", () => modals.toggleLibrary());
  document.getElementById("btnFullscreen")?.addEventListener("click", () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => {});
    } else {
      void document.exitFullscreen().catch(() => {});
    }
  });

  btnPlay?.addEventListener("click", () => void audio.togglePlay().catch(() => {}));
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

  window.addEventListener("resize", () => visualizer.resize());

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      modals.closeAll();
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
      void audio.togglePlay().catch(() => {});
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      audio.seek(audio.getTime() + 5);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      audio.seek(audio.getTime() - 5);
    }
  });

  // Boot offline library + bundled snapshot manifest immediately
  void Promise.all([loadLibraryIndex(), fetchSnapshotManifest(), getStorageQuota()]).then(
    ([lib, snap, quota]) => {
      library = lib;
      snapshots = snap;
      modals.renderLibrary(library, snapshots);
      modals.renderQuota(quota.usageBytes, quota.quotaBytes);
      if (library.length === 0 && snapshots.length > 0) {
        const firstSnap = snapshots[0];
        if (firstSnap) void viewSnapshotEntry(firstSnap);
      }
    }
  );

  // 60fps main animation loop (pauses cleanly when tab hidden)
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

    visualizer.draw(bands, dur > 0 ? cur / dur : 0, settings.accentColor, playing);
    coverPulse.update(bands, playing);
    lyricsRenderer.update(cur);

    window.requestAnimationFrame(frame);
  }
  window.requestAnimationFrame(frame);
}
