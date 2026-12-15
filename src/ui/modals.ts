import type { ItunesSearchResult, R2TrackItem, SnapshotManifestEntry } from "../net/api";
import type { LocalTrack } from "../store/library";
import type { PlaylistTrackItem, SavedPlaylist } from "../store/playlists";
import type {
  AppSettings,
  ControlsStyle,
  CoverStyle,
  LyricsStyle,
  VisualizerStyle,
} from "../store/settings";

export interface ModalCallbacks {
  readonly onPlayLocal: (track: LocalTrack, index: number) => void;
  readonly onPlayR2: (track: R2TrackItem, index: number) => void;
  readonly onPlayPlaylistTrack: (tracks: readonly PlaylistTrackItem[], index: number) => void;
  readonly onViewSnapshot: (entry: SnapshotManifestEntry) => void;
  readonly onSearchRemote: (query: string) => Promise<readonly ItunesSearchResult[]>;
  readonly onPlaySearchResult: (result: ItunesSearchResult) => void;
  readonly onApplyTagFix: (result: ItunesSearchResult) => void;
  readonly onImportFolder: () => void;
  readonly onImportPlaylistUrl: (url: string) => Promise<void>;
  readonly onImportPlaylistFile: () => Promise<void>;
  readonly onExportPlaylistJson: (playlist: SavedPlaylist) => void;
  readonly onExportPlaylistM3u: (playlist: SavedPlaylist) => void;
  readonly onExportAllPlaylists: () => void;
  readonly onExportPreset: () => string;
  readonly onImportPreset: (rawJson: string) => boolean;
  readonly onSettingChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export interface ModalsManager {
  toggleLibrary(): void;
  toggleSearch(): void;
  toggleStudio(): void;
  closeAll(): void;
  renderLibrary(
    tracks: readonly LocalTrack[],
    r2Tracks: readonly R2TrackItem[],
    r2Configured: boolean,
    playlists: readonly SavedPlaylist[],
    snapshots: readonly SnapshotManifestEntry[]
  ): void;
  renderQuota(usageBytes: number, quotaBytes: number): void;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function createModalsManager(
  root: HTMLElement,
  initialSettings: AppSettings,
  callbacks: ModalCallbacks
): ModalsManager {
  const libModal = document.createElement("div");
  libModal.className = "modal-panel";
  libModal.id = "libraryModal";
  libModal.innerHTML = `
    <div class="modal-header">
      <span id="libHeaderTitle">Library &amp; Playlists</span>
      <button class="modal-close" type="button" data-close="1">&#x2715;</button>
    </div>
    <div class="modal-tabs">
      <button class="tab-btn active" type="button" data-tab="playlists">Playlists</button>
      <button class="tab-btn" type="button" data-tab="local">Local</button>
      <button class="tab-btn" type="button" data-tab="r2">Cloud R2</button>
      <button class="tab-btn" type="button" data-tab="snapshot">Snapshot</button>
    </div>
    <div class="modal-input-row" id="plImportBar">
      <input id="plUrlInput" class="modal-input" type="text" placeholder="Spotify or YouTube playlist URL..." />
      <button id="plImportUrlBtn" class="modal-action-btn" type="button">Import</button>
    </div>
    <div class="modal-tabs" id="plFileActions">
      <button class="tab-btn" type="button" id="plImportFileBtn">Import JSON/M3U</button>
      <button class="tab-btn" type="button" id="plExportAllBtn">Export All</button>
      <button class="tab-btn" type="button" id="modalImportBtn">+ Audio Folder</button>
    </div>
    <div class="modal-list" id="libraryList"></div>
  `;

  const searchModal = document.createElement("div");
  searchModal.className = "modal-panel";
  searchModal.id = "searchModal";
  searchModal.innerHTML = `
    <div class="modal-header">
      <span>Search Songs &amp; Library</span>
      <button class="modal-close" type="button" data-close="1">&#x2715;</button>
    </div>
    <div class="modal-input-row">
      <input id="searchInput" class="modal-input" type="text" placeholder="Search song or artist..." />
      <button id="searchRunBtn" class="modal-action-btn" type="button">Search</button>
    </div>
    <div class="modal-list" id="searchResults"></div>
  `;

  const studioModal = document.createElement("div");
  studioModal.className = "modal-panel";
  studioModal.id = "studioModal";
  studioModal.innerHTML = `
    <div class="modal-header">
      <span>Theme Studio</span>
      <button class="modal-close" type="button" data-close="1">&#x2715;</button>
    </div>
    <div class="studio-grid">
      <label class="studio-row">
        <span>Cover Style</span>
        <select id="stCoverStyle" class="modal-input">
          <option value="cdcase">CD Jewel Case</option>
          <option value="vinyl3d">3D Vinyl Sleeve</option>
          <option value="disc">Spinning Disc</option>
          <option value="circle">Floating Circle</option>
          <option value="minimal">Minimal Square</option>
        </select>
      </label>
      <label class="studio-row">
        <span>Lyrics Style</span>
        <select id="stLyricsStyle" class="modal-input">
          <option value="centered">Centered Spicy</option>
          <option value="cards">Glass Cards</option>
          <option value="neon">Neon Glow</option>
          <option value="minimal">Minimal Clean</option>
        </select>
      </label>
      <label class="studio-row">
        <span>Visualizer Style</span>
        <select id="stVisStyle" class="modal-input">
          <option value="wave">Fluid Sine Wave</option>
          <option value="dots">Dotted Rhythm</option>
          <option value="bars">Spectrum Bars</option>
        </select>
      </label>
      <label class="studio-row">
        <span>Controls Style</span>
        <select id="stControlsStyle" class="modal-input">
          <option value="default">Clean Floating</option>
          <option value="capsule">Glass Capsule</option>
        </select>
      </label>
      <label class="studio-row">
        <span>Font</span>
        <select id="stFont" class="modal-input">
          <option value='-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'>Modern Sans</option>
          <option value="'Georgia', 'Times New Roman', serif">Classic Serif</option>
          <option value="'Consolas', 'Courier New', monospace">Monospace</option>
        </select>
      </label>
      <label class="studio-row">
        <span>Lyric Size (<span id="stSizeVal">${initialSettings.fontSizePx}</span>px)</span>
        <input id="stSize" type="range" min="18" max="54" value="${initialSettings.fontSizePx}" />
      </label>
      <label class="studio-row">
        <span>Accent Color</span>
        <input id="stAccent" type="color" value="${initialSettings.accentColor}" />
      </label>
      <div class="studio-row">
        <span>Auto Cover Accent Color</span>
        <button id="stAutoColBtn" class="modal-action-btn" type="button">${initialSettings.autoCoverColor ? "ON" : "OFF"}</button>
      </div>
      <div class="studio-row">
        <span>Depth Blur Focus</span>
        <button id="stBlurBtn" class="modal-action-btn" type="button">${initialSettings.blurFocus ? "ON" : "OFF"}</button>
      </div>
      <div class="studio-row">
        <span>Audio Normalization (AGC)</span>
        <button id="stNormBtn" class="modal-action-btn" type="button">${initialSettings.audioNorm ? "ON" : "OFF"}</button>
      </div>
      <div class="studio-row">
        <span>Direct Fallback (Bypass Worker)</span>
        <button id="stDirectBtn" class="modal-action-btn" type="button">${initialSettings.directFallback ? "ON" : "OFF"}</button>
      </div>
      <div class="studio-row">
        <span>Offline Storage (OPFS)</span>
        <span id="stQuotaText" class="muted-label">Calculating...</span>
      </div>
      <div class="studio-preset-row">
        <input id="stPresetInput" class="modal-input" type="text" placeholder="Theme & layout preset code..." />
        <button id="stPresetCopyBtn" class="modal-action-btn" type="button">Copy</button>
        <button id="stPresetLoadBtn" class="modal-action-btn" type="button">Load</button>
      </div>
    </div>
  `;

  root.appendChild(libModal);
  root.appendChild(searchModal);
  root.appendChild(studioModal);

  let activeTab: "playlists" | "local" | "r2" | "snapshot" = "playlists";
  let openPlaylist: SavedPlaylist | null = null;
  let cachedTracks: readonly LocalTrack[] = [];
  let cachedR2Tracks: readonly R2TrackItem[] = [];
  let cachedR2Configured = false;
  let cachedPlaylists: readonly SavedPlaylist[] = [];
  let cachedSnapshots: readonly SnapshotManifestEntry[] = [];
  let blurState = initialSettings.blurFocus;
  let autoColState = initialSettings.autoCoverColor;
  let normState = initialSettings.audioNorm;
  let directState = initialSettings.directFallback;

  function closeAll(): void {
    libModal.classList.remove("open");
    searchModal.classList.remove("open");
    studioModal.classList.remove("open");
  }

  for (const panel of [libModal, searchModal, studioModal]) {
    panel.querySelector("[data-close]")?.addEventListener("click", closeAll);
  }

  function paintLibraryList(): void {
    const list = libModal.querySelector("#libraryList");
    const hdr = libModal.querySelector("#libHeaderTitle");
    const importBar = libModal.querySelector<HTMLElement>("#plImportBar");
    const fileActions = libModal.querySelector<HTMLElement>("#plFileActions");
    if (!list) return;

    if (importBar) importBar.style.display = activeTab === "playlists" && !openPlaylist ? "flex" : "none";
    if (fileActions) fileActions.style.display = activeTab === "playlists" && !openPlaylist ? "flex" : "none";
    list.innerHTML = "";

    if (activeTab === "playlists") {
      if (openPlaylist) {
        const pl = openPlaylist;
        if (hdr) {
          hdr.innerHTML = `<button type="button" class="row-pill" id="backToPlsBtn">&larr; Playlists</button> ${escapeHtml(pl.name)}`;
          hdr.querySelector("#backToPlsBtn")?.addEventListener("click", () => {
            openPlaylist = null;
            paintLibraryList();
          });
        }
        pl.tracks.forEach((tr, idx) => {
          const row = document.createElement("button");
          row.type = "button";
          row.className = "modal-row";
          row.innerHTML = `
            <span class="row-index">${idx + 1}</span>
            <span class="row-meta">
              <span class="row-title">${escapeHtml(tr.title)}</span>
              <span class="row-sub">${escapeHtml(tr.artist)}</span>
            </span>
            <span class="row-pill">Play</span>
          `;
          row.addEventListener("click", () => {
            closeAll();
            callbacks.onPlayPlaylistTrack(pl.tracks, idx);
          });
          list.appendChild(row);
        });
        return;
      }

      if (hdr) hdr.textContent = "Library & Playlists";
      if (cachedPlaylists.length === 0) {
        list.innerHTML =
          '<div class="modal-empty">Paste a public Spotify or YouTube playlist link above, or import a JSON/M3U file.</div>';
        return;
      }

      for (const pl of cachedPlaylists) {
        const row = document.createElement("div");
        row.className = "modal-row";
        row.innerHTML = `
          <span class="row-index">${pl.source === "spotify" ? "SP" : pl.source === "youtube" ? "YT" : "PL"}</span>
          <span class="row-meta">
            <span class="row-title">${escapeHtml(pl.name)}</span>
            <span class="row-sub">${pl.tracks.length} tracks</span>
          </span>
          <button class="row-pill" type="button" data-act="play">Play</button>
          <button class="row-pill" type="button" data-act="json">JSON</button>
          <button class="row-pill" type="button" data-act="m3u">M3U</button>
        `;
        row.querySelector('[data-act="play"]')?.addEventListener("click", (e) => {
          e.stopPropagation();
          closeAll();
          callbacks.onPlayPlaylistTrack(pl.tracks, 0);
        });
        row.querySelector('[data-act="json"]')?.addEventListener("click", (e) => {
          e.stopPropagation();
          callbacks.onExportPlaylistJson(pl);
        });
        row.querySelector('[data-act="m3u"]')?.addEventListener("click", (e) => {
          e.stopPropagation();
          callbacks.onExportPlaylistM3u(pl);
        });
        row.addEventListener("click", () => {
          openPlaylist = pl;
          paintLibraryList();
        });
        list.appendChild(row);
      }
      return;
    }

    if (hdr) {
      hdr.textContent =
        activeTab === "local"
          ? "Local Audio Folder (OPFS)"
          : activeTab === "r2"
            ? "Cloudflare R2 Library"
            : "Bundled Snapshot";
    }

    if (activeTab === "local") {
      if (cachedTracks.length === 0) {
        list.innerHTML =
          '<div class="modal-empty">No local audio imported yet. Click the Folder icon in the top bar to load local songs.</div>';
        return;
      }
      cachedTracks.forEach((track, idx) => {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "modal-row";
        row.innerHTML = `
          <span class="row-index">${idx + 1}</span>
          <span class="row-meta">
            <span class="row-title">${escapeHtml(track.title)}</span>
            <span class="row-sub">${escapeHtml(track.artist)}</span>
          </span>
          <span class="row-pill">Local</span>
        `;
        row.addEventListener("click", () => {
          closeAll();
          callbacks.onPlayLocal(track, idx);
        });
        list.appendChild(row);
      });
    } else if (activeTab === "r2") {
      if (!cachedR2Configured) {
        list.innerHTML =
          '<div class="modal-empty">Cloudflare R2 not bound yet. Create bucket ezlyrics-music in Cloudflare R2 and attach it to your Worker as MUSIC_BUCKET.</div>';
        return;
      }
      if (cachedR2Tracks.length === 0) {
        list.innerHTML =
          '<div class="modal-empty">MUSIC_BUCKET is connected and empty. Upload MP3 or M4A files using node scripts/upload-r2.mjs.</div>';
        return;
      }
      cachedR2Tracks.forEach((track, idx) => {
        const mb = (track.size / (1024 * 1024)).toFixed(1);
        const row = document.createElement("button");
        row.type = "button";
        row.className = "modal-row";
        row.innerHTML = `
          <span class="row-index">${idx + 1}</span>
          <span class="row-meta">
            <span class="row-title">${escapeHtml(track.title)}</span>
            <span class="row-sub">${escapeHtml(track.artist || "R2 Cloud")} · ${mb} MB</span>
          </span>
          <span class="row-pill">R2</span>
        `;
        row.addEventListener("click", () => {
          closeAll();
          callbacks.onPlayR2(track, idx);
        });
        list.appendChild(row);
      });
    } else {
      cachedSnapshots.slice(0, 120).forEach((entry, idx) => {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "modal-row";
        row.innerHTML = `
          <span class="row-index">${idx + 1}</span>
          <span class="row-meta">
            <span class="row-title">${escapeHtml(entry.title)}</span>
            <span class="row-sub">${escapeHtml(entry.artist)}</span>
          </span>
          <span class="row-pill">Play</span>
        `;
        row.addEventListener("click", () => {
          closeAll();
          callbacks.onViewSnapshot(entry);
        });
        list.appendChild(row);
      });
    }
  }

  libModal.querySelectorAll<HTMLButtonElement>(".tab-btn[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.tab;
      activeTab =
        t === "local" ? "local" : t === "r2" ? "r2" : t === "snapshot" ? "snapshot" : "playlists";
      openPlaylist = null;
      libModal.querySelectorAll(".tab-btn[data-tab]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      paintLibraryList();
    });
  });

  const plUrlInput = libModal.querySelector<HTMLInputElement>("#plUrlInput");
  const plImportUrlBtn = libModal.querySelector<HTMLButtonElement>("#plImportUrlBtn");
  const runUrlImport = async (): Promise<void> => {
    const val = plUrlInput?.value.trim() ?? "";
    if (!val) return;
    if (plImportUrlBtn) plImportUrlBtn.textContent = "...";
    await callbacks.onImportPlaylistUrl(val);
    if (plUrlInput) plUrlInput.value = "";
    if (plImportUrlBtn) plImportUrlBtn.textContent = "Import";
  };
  plImportUrlBtn?.addEventListener("click", () => void runUrlImport());
  plUrlInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void runUrlImport();
  });

  libModal.querySelector("#plImportFileBtn")?.addEventListener("click", () => {
    void callbacks.onImportPlaylistFile();
  });
  libModal.querySelector("#plExportAllBtn")?.addEventListener("click", () => {
    callbacks.onExportAllPlaylists();
  });
  libModal.querySelector("#modalImportBtn")?.addEventListener("click", () => {
    callbacks.onImportFolder();
  });

  async function runSearch(): Promise<void> {
    const inp = searchModal.querySelector<HTMLInputElement>("#searchInput");
    const resEl = searchModal.querySelector("#searchResults");
    if (!inp || !resEl) return;
    const q = inp.value.trim();
    if (!q) return;

    resEl.innerHTML = '<div class="modal-empty">Searching...</div>';
    const qLow = q.toLowerCase();

    const localMatches = cachedTracks.filter(
      (t) => t.title.toLowerCase().includes(qLow) || t.artist.toLowerCase().includes(qLow)
    );
    const snapMatches = cachedSnapshots.filter(
      (s) => s.title.toLowerCase().includes(qLow) || s.artist.toLowerCase().includes(qLow)
    );
    const remoteMatches = await callbacks.onSearchRemote(q);

    resEl.innerHTML = "";

    for (const track of localMatches.slice(0, 6)) {
      const idx = cachedTracks.indexOf(track);
      const row = document.createElement("button");
      row.type = "button";
      row.className = "modal-row";
      row.innerHTML = `
        <span class="row-index">L</span>
        <span class="row-meta">
          <span class="row-title">${escapeHtml(track.title)}</span>
          <span class="row-sub">${escapeHtml(track.artist)} (Local)</span>
        </span>
        <span class="row-pill">Play</span>
      `;
      row.addEventListener("click", () => {
        closeAll();
        callbacks.onPlayLocal(track, Math.max(0, idx));
      });
      resEl.appendChild(row);
    }

    for (const item of remoteMatches.slice(0, 8)) {
      const row = document.createElement("div");
      row.className = "modal-row";
      row.innerHTML = `
        <span class="row-index">W</span>
        <span class="row-meta">
          <span class="row-title">${escapeHtml(item.trackName)}</span>
          <span class="row-sub">${escapeHtml(item.artistName)}</span>
        </span>
        <button class="row-pill" type="button" data-act="play">Play</button>
        <button class="row-pill" type="button" data-act="tag">Tag</button>
      `;
      row.querySelector('[data-act="play"]')?.addEventListener("click", (e) => {
        e.stopPropagation();
        closeAll();
        callbacks.onPlaySearchResult(item);
      });
      row.querySelector('[data-act="tag"]')?.addEventListener("click", (e) => {
        e.stopPropagation();
        callbacks.onApplyTagFix(item);
        closeAll();
      });
      row.addEventListener("click", () => {
        closeAll();
        callbacks.onPlaySearchResult(item);
      });
      resEl.appendChild(row);
    }

    for (const entry of snapMatches.slice(0, 6)) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "modal-row";
      row.innerHTML = `
        <span class="row-index">S</span>
        <span class="row-meta">
          <span class="row-title">${escapeHtml(entry.title)}</span>
          <span class="row-sub">${escapeHtml(entry.artist)} (Snapshot)</span>
        </span>
        <span class="row-pill">Play</span>
      `;
      row.addEventListener("click", () => {
        closeAll();
        callbacks.onViewSnapshot(entry);
      });
      resEl.appendChild(row);
    }

    if (resEl.children.length === 0) {
      resEl.innerHTML = '<div class="modal-empty">No matching songs found.</div>';
    }
  }

  searchModal.querySelector("#searchRunBtn")?.addEventListener("click", () => void runSearch());
  searchModal.querySelector<HTMLInputElement>("#searchInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void runSearch();
  });

  const stCoverStyle = studioModal.querySelector<HTMLSelectElement>("#stCoverStyle");
  if (stCoverStyle) {
    stCoverStyle.value = initialSettings.coverStyle;
    stCoverStyle.addEventListener("change", () =>
      callbacks.onSettingChange("coverStyle", stCoverStyle.value as CoverStyle)
    );
  }
  const stLyricsStyle = studioModal.querySelector<HTMLSelectElement>("#stLyricsStyle");
  if (stLyricsStyle) {
    stLyricsStyle.value = initialSettings.lyricsStyle;
    stLyricsStyle.addEventListener("change", () =>
      callbacks.onSettingChange("lyricsStyle", stLyricsStyle.value as LyricsStyle)
    );
  }
  const stVisStyle = studioModal.querySelector<HTMLSelectElement>("#stVisStyle");
  if (stVisStyle) {
    stVisStyle.value = initialSettings.visualizerStyle;
    stVisStyle.addEventListener("change", () =>
      callbacks.onSettingChange("visualizerStyle", stVisStyle.value as VisualizerStyle)
    );
  }
  const stControlsStyle = studioModal.querySelector<HTMLSelectElement>("#stControlsStyle");
  if (stControlsStyle) {
    stControlsStyle.value = initialSettings.controlsStyle;
    stControlsStyle.addEventListener("change", () =>
      callbacks.onSettingChange("controlsStyle", stControlsStyle.value as ControlsStyle)
    );
  }
  const stFont = studioModal.querySelector<HTMLSelectElement>("#stFont");
  if (stFont) {
    stFont.value = initialSettings.fontFamily;
    stFont.addEventListener("change", () => callbacks.onSettingChange("fontFamily", stFont.value));
  }
  const stSize = studioModal.querySelector<HTMLInputElement>("#stSize");
  const stSizeVal = studioModal.querySelector("#stSizeVal");
  stSize?.addEventListener("input", () => {
    const val = Number(stSize.value);
    if (stSizeVal) stSizeVal.textContent = String(val);
    callbacks.onSettingChange("fontSizePx", val);
  });
  const stAccent = studioModal.querySelector<HTMLInputElement>("#stAccent");
  stAccent?.addEventListener("input", () => callbacks.onSettingChange("accentColor", stAccent.value));
  const stAutoColBtn = studioModal.querySelector<HTMLButtonElement>("#stAutoColBtn");
  stAutoColBtn?.addEventListener("click", () => {
    autoColState = !autoColState;
    stAutoColBtn.textContent = autoColState ? "ON" : "OFF";
    callbacks.onSettingChange("autoCoverColor", autoColState);
  });
  const stBlurBtn = studioModal.querySelector<HTMLButtonElement>("#stBlurBtn");
  stBlurBtn?.addEventListener("click", () => {
    blurState = !blurState;
    stBlurBtn.textContent = blurState ? "ON" : "OFF";
    callbacks.onSettingChange("blurFocus", blurState);
  });
  const stNormBtn = studioModal.querySelector<HTMLButtonElement>("#stNormBtn");
  stNormBtn?.addEventListener("click", () => {
    normState = !normState;
    stNormBtn.textContent = normState ? "ON" : "OFF";
    callbacks.onSettingChange("audioNorm", normState);
  });
  const stDirectBtn = studioModal.querySelector<HTMLButtonElement>("#stDirectBtn");
  stDirectBtn?.addEventListener("click", () => {
    directState = !directState;
    stDirectBtn.textContent = directState ? "ON" : "OFF";
    callbacks.onSettingChange("directFallback", directState);
  });

  const stPresetInput = studioModal.querySelector<HTMLInputElement>("#stPresetInput");
  studioModal.querySelector("#stPresetCopyBtn")?.addEventListener("click", () => {
    const code = callbacks.onExportPreset();
    if (stPresetInput) stPresetInput.value = code;
    void navigator.clipboard?.writeText(code).catch(() => {});
  });
  studioModal.querySelector("#stPresetLoadBtn")?.addEventListener("click", () => {
    const raw = stPresetInput?.value.trim() ?? "";
    if (!raw) return;
    if (callbacks.onImportPreset(raw) && stPresetInput) {
      stPresetInput.value = "";
    }
  });

  return {
    toggleLibrary(): void {
      const wasOpen = libModal.classList.contains("open");
      closeAll();
      if (!wasOpen) {
        paintLibraryList();
        libModal.classList.add("open");
      }
    },
    toggleSearch(): void {
      const wasOpen = searchModal.classList.contains("open");
      closeAll();
      if (!wasOpen) {
        searchModal.classList.add("open");
        window.setTimeout(() => searchModal.querySelector<HTMLInputElement>("#searchInput")?.focus(), 40);
      }
    },
    toggleStudio(): void {
      const wasOpen = studioModal.classList.contains("open");
      closeAll();
      if (!wasOpen) studioModal.classList.add("open");
    },
    closeAll,
    renderLibrary(tracks, r2Tracks, r2Configured, playlists, snapshots): void {
      cachedTracks = tracks;
      cachedR2Tracks = r2Tracks;
      cachedR2Configured = r2Configured;
      cachedPlaylists = playlists;
      cachedSnapshots = snapshots;
      if (libModal.classList.contains("open")) paintLibraryList();
    },
    renderQuota(usageBytes, quotaBytes): void {
      const el = studioModal.querySelector("#stQuotaText");
      if (!el) return;
      const usedMb = (usageBytes / (1024 * 1024)).toFixed(1);
      const totalMb = quotaBytes > 0 ? `${(quotaBytes / (1024 * 1024)).toFixed(0)} MB` : "OK";
      el.textContent = `${usedMb} MB / ${totalMb}`;
    },
  };
}
