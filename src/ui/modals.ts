import type { ItunesSearchResult, SnapshotManifestEntry } from "../net/api";
import type { LocalTrack } from "../store/library";
import type { AppSettings } from "../store/settings";

export interface ModalCallbacks {
  readonly onPlayLocal: (track: LocalTrack, index: number) => void;
  readonly onViewSnapshot: (entry: SnapshotManifestEntry) => void;
  readonly onSearchTags: (query: string) => Promise<readonly ItunesSearchResult[]>;
  readonly onApplyTagFix: (result: ItunesSearchResult) => void;
  readonly onPlayPreview: (result: ItunesSearchResult) => void;
  readonly onImportFolder: () => void;
  readonly onSettingChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export interface ModalsManager {
  toggleLibrary(): void;
  toggleSearch(): void;
  toggleStudio(): void;
  closeAll(): void;
  renderLibrary(tracks: readonly LocalTrack[], snapshots: readonly SnapshotManifestEntry[]): void;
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
      <span>Library &amp; Offline Snapshot</span>
      <button class="modal-close" type="button" data-close="1">&#x2715;</button>
    </div>
    <div class="modal-tabs">
      <button class="tab-btn active" type="button" data-tab="local">Local Folder</button>
      <button class="tab-btn" type="button" data-tab="snapshot">Bundled Snapshot</button>
      <button class="tab-btn" type="button" id="modalImportBtn">+ Import Folder</button>
    </div>
    <div class="modal-list" id="libraryList"></div>
  `;

  const searchModal = document.createElement("div");
  searchModal.className = "modal-panel";
  searchModal.id = "searchModal";
  searchModal.innerHTML = `
    <div class="modal-header">
      <span>Search Library &amp; Tag Fix</span>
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
        <span>Font</span>
        <select id="stFont" class="modal-input">
          <option value='-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'>Modern Sans</option>
          <option value="'Georgia', 'Times New Roman', serif">Classic Serif</option>
          <option value="'Consolas', 'Courier New', monospace">Monospace</option>
        </select>
      </label>
      <label class="studio-row">
        <span>Lyric Size (<span id="stSizeVal">${initialSettings.fontSizePx}</span>px)</span>
        <input id="stSize" type="range" min="18" max="38" value="${initialSettings.fontSizePx}" />
      </label>
      <label class="studio-row">
        <span>Accent Color</span>
        <input id="stAccent" type="color" value="${initialSettings.accentColor}" />
      </label>
      <div class="studio-row">
        <span>Depth Blur Focus</span>
        <button id="stBlurBtn" class="modal-action-btn" type="button">${initialSettings.blurFocus ? "ON" : "OFF"}</button>
      </div>
      <div class="studio-row">
        <span>Offline Storage (OPFS)</span>
        <span id="stQuotaText" class="muted-label">Calculating...</span>
      </div>
    </div>
  `;

  root.appendChild(libModal);
  root.appendChild(searchModal);
  root.appendChild(studioModal);

  let activeTab: "local" | "snapshot" = "local";
  let cachedTracks: readonly LocalTrack[] = [];
  let cachedSnapshots: readonly SnapshotManifestEntry[] = [];
  let blurState = initialSettings.blurFocus;

  function closeAll(): void {
    libModal.classList.remove("open");
    searchModal.classList.remove("open");
    studioModal.classList.remove("open");
  }

  for (const panel of [libModal, searchModal, studioModal]) {
    const closeBtn = panel.querySelector("[data-close]");
    closeBtn?.addEventListener("click", closeAll);
  }

  function paintLibraryList(): void {
    const list = libModal.querySelector("#libraryList");
    if (!list) return;
    list.innerHTML = "";

    if (activeTab === "local") {
      if (cachedTracks.length === 0) {
        list.innerHTML = '<div class="modal-empty">No local audio imported yet. Click "+ Import Folder" to pick your music folder.</div>';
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
          <span class="row-pill">Play</span>
        `;
        row.addEventListener("click", () => {
          closeAll();
          callbacks.onPlayLocal(track, idx);
        });
        list.appendChild(row);
      });
    } else {
      if (cachedSnapshots.length === 0) {
        list.innerHTML = '<div class="modal-empty">No bundled snapshot entries found.</div>';
        return;
      }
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
          <span class="row-pill">Lyrics</span>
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
      const tab = btn.dataset.tab === "snapshot" ? "snapshot" : "local";
      activeTab = tab;
      libModal.querySelectorAll(".tab-btn[data-tab]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      paintLibraryList();
    });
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

    // Local matches first (works 100% offline)
    const localMatches = cachedTracks.filter(
      (t) => t.title.toLowerCase().includes(qLow) || t.artist.toLowerCase().includes(qLow)
    );
    const snapMatches = cachedSnapshots.filter(
      (s) => s.title.toLowerCase().includes(qLow) || s.artist.toLowerCase().includes(qLow)
    );
    const remoteMatches = await callbacks.onSearchTags(q);

    resEl.innerHTML = "";

    for (const track of localMatches.slice(0, 8)) {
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
        <span class="row-pill">Lyrics</span>
      `;
      row.addEventListener("click", () => {
        closeAll();
        callbacks.onViewSnapshot(entry);
      });
      resEl.appendChild(row);
    }

    for (const item of remoteMatches.slice(0, 6)) {
      const row = document.createElement("div");
      row.className = "modal-row";
      row.innerHTML = `
        <span class="row-index">iT</span>
        <span class="row-meta">
          <span class="row-title">${escapeHtml(item.trackName)}</span>
          <span class="row-sub">${escapeHtml(item.artistName)}</span>
        </span>
        <button class="row-pill" type="button" data-act="tag">Fix Tag</button>
        ${item.previewUrl ? '<button class="row-pill" type="button" data-act="preview">30s</button>' : ""}
      `;
      row.querySelector('[data-act="tag"]')?.addEventListener("click", () => {
        callbacks.onApplyTagFix(item);
        closeAll();
      });
      row.querySelector('[data-act="preview"]')?.addEventListener("click", () => {
        callbacks.onPlayPreview(item);
        closeAll();
      });
      resEl.appendChild(row);
    }

    if (resEl.children.length === 0) {
      resEl.innerHTML = '<div class="modal-empty">No matching local, snapshot, or tag results.</div>';
    }
  }

  searchModal.querySelector("#searchRunBtn")?.addEventListener("click", () => {
    void runSearch();
  });
  searchModal.querySelector<HTMLInputElement>("#searchInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void runSearch();
  });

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
  stAccent?.addEventListener("input", () => {
    callbacks.onSettingChange("accentColor", stAccent.value);
  });
  const stBlurBtn = studioModal.querySelector<HTMLButtonElement>("#stBlurBtn");
  stBlurBtn?.addEventListener("click", () => {
    blurState = !blurState;
    stBlurBtn.textContent = blurState ? "ON" : "OFF";
    callbacks.onSettingChange("blurFocus", blurState);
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
        window.setTimeout(() => {
          searchModal.querySelector<HTMLInputElement>("#searchInput")?.focus();
        }, 40);
      }
    },
    toggleStudio(): void {
      const wasOpen = studioModal.classList.contains("open");
      closeAll();
      if (!wasOpen) studioModal.classList.add("open");
    },
    closeAll,
    renderLibrary(tracks, snapshots): void {
      cachedTracks = tracks;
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
