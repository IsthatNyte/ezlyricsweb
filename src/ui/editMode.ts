export interface PartTransform {
  x: number;
  y: number;
  scale: number;
  hidden: boolean;
}

export type PartKey = "cover" | "trackinfo" | "visualizer" | "controls" | "lyrics";

type LayoutMap = Record<PartKey, PartTransform>;

const STORAGE_KEY = "ezlyrics_layout_v2";
const SNAP_PX = 12;

const PART_LABELS: Record<PartKey, string> = {
  cover: "Album Cover",
  trackinfo: "Track Title & Artist",
  visualizer: "Waveform & Time",
  controls: "Playback Controls",
  lyrics: "Lyrics Panel",
};

function defaultLayout(): LayoutMap {
  return {
    cover: { x: 0, y: 0, scale: 1, hidden: false },
    trackinfo: { x: 0, y: 0, scale: 1, hidden: false },
    visualizer: { x: 0, y: 0, scale: 1, hidden: false },
    controls: { x: 0, y: 0, scale: 1, hidden: false },
    lyrics: { x: 0, y: 0, scale: 1, hidden: false },
  };
}

function loadLayout(): LayoutMap {
  const base = defaultLayout();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return base;
    const rec = parsed as Record<string, unknown>;
    for (const k of Object.keys(base) as PartKey[]) {
      const item = rec[k];
      if (typeof item === "object" && item !== null) {
        const r = item as Record<string, unknown>;
        base[k] = {
          x: typeof r.x === "number" ? r.x : 0,
          y: typeof r.y === "number" ? r.y : 0,
          scale: typeof r.scale === "number" ? Math.max(0.55, Math.min(1.6, r.scale)) : 1,
          hidden: Boolean(r.hidden),
        };
      }
    }
  } catch {
    // Use defaults
  }
  return base;
}

function saveLayout(layout: LayoutMap): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // Ignore storage error
  }
}

export interface GridEditorController {
  toggleEditMode(): boolean;
  toggleRemoveMode(): boolean;
  toggleAddDropdown(anchor: HTMLElement): void;
  resetLayout(): void;
  closeDropdown(): void;
}

export function createGridEditor(
  appRoot: HTMLElement,
  onToast: (msg: string) => void,
  onPartResize?: () => void
): GridEditorController {
  let layout = loadLayout();
  let editMode = false;
  let removeMode = false;

  const gridOverlay = document.createElement("div");
  gridOverlay.className = "snap-grid-overlay";
  appRoot.appendChild(gridOverlay);

  const addDropdown = document.createElement("div");
  addDropdown.className = "add-part-dropdown";
  appRoot.appendChild(addDropdown);

  const partEls = new Map<PartKey, HTMLElement>();
  const keys: PartKey[] = ["cover", "trackinfo", "visualizer", "controls", "lyrics"];

  function clampOffset(el: HTMLElement, x: number, y: number): { x: number; y: number } {
    const vw = window.innerWidth || 960;
    const vh = window.innerHeight || 580;
    const maxX = Math.max(24, Math.floor(vw * 0.38));
    const maxY = Math.max(24, Math.floor(vh * 0.35));
    const clampedX = Math.max(-maxX, Math.min(maxX, x));
    const clampedY = Math.max(-maxY, Math.min(maxY, y));
    // Guard against pushing the element's left edge past x=8px
    const rect = el.getBoundingClientRect();
    const curShiftX = Number(el.dataset.shiftX || "0");
    const baseLeft = rect.left - curShiftX;
    const minAllowedX = 8 - baseLeft;
    const maxAllowedX = vw - 8 - (baseLeft + rect.width);
    const safeX =
      minAllowedX <= maxAllowedX
        ? Math.max(minAllowedX, Math.min(maxAllowedX, clampedX))
        : 0;
    return { x: Math.round(safeX), y: Math.round(clampedY) };
  }

  function applyPart(key: PartKey): void {
    const el = partEls.get(key);
    if (!el) return;
    const st = layout[key];
    el.classList.toggle("part-hidden", st.hidden);

    // Apply real layout scaling per part so elements resize cleanly without clipping or overlapping
    const rootStyle = document.documentElement.style;
    const sc = st.scale.toFixed(3);
    if (key === "cover") {
      rootStyle.setProperty("--part-cover-scale", sc);
    } else if (key === "trackinfo") {
      rootStyle.setProperty("--part-title-scale", sc);
    } else if (key === "visualizer") {
      rootStyle.setProperty("--part-vis-scale", sc);
    } else if (key === "controls") {
      rootStyle.setProperty("--part-ctrl-scale", sc);
    } else if (key === "lyrics") {
      rootStyle.setProperty("--part-lyrics-scale", sc);
    }

    if (st.x === 0 && st.y === 0) {
      el.dataset.shiftX = "0";
      el.style.transform = "";
    } else {
      const safe = clampOffset(el, st.x, st.y);
      el.dataset.shiftX = String(safe.x);
      el.style.transform = `translate3d(${safe.x}px, ${safe.y}px, 0)`;
    }
  }

  for (const key of keys) {
    const el = document.querySelector<HTMLElement>(`[data-part="${key}"]`);
    if (!el) continue;
    el.classList.add("ui-part");
    partEls.set(key, el);

    // Bottom-right white circular scale handle (matching desktop edit mode screenshot)
    const handle = document.createElement("div");
    handle.className = "part-scale-handle";
    handle.title = "Drag to resize";
    el.appendChild(handle);

    // Drag to move (snapping to 12px grid)
    el.addEventListener("pointerdown", (e) => {
      if (removeMode) {
        e.preventDefault();
        e.stopPropagation();
        layout[key].hidden = true;
        applyPart(key);
        saveLayout(layout);
        onToast(`Hidden ${PART_LABELS[key]}`);
        return;
      }
      if (!editMode || e.target === handle) return;
      e.preventDefault();
      e.stopPropagation();

      const startX = e.clientX;
      const startY = e.clientY;
      const origX = layout[key].x;
      const origY = layout[key].y;
      el.classList.add("dragging-part");

      const onMove = (mv: PointerEvent): void => {
        const dx = mv.clientX - startX;
        const dy = mv.clientY - startY;
        layout[key].x = Math.round((origX + dx) / SNAP_PX) * SNAP_PX;
        layout[key].y = Math.round((origY + dy) / SNAP_PX) * SNAP_PX;
        applyPart(key);
      };
      const onUp = (): void => {
        el.classList.remove("dragging-part");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        saveLayout(layout);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    // Drag white corner handle to scale
    handle.addEventListener("pointerdown", (e) => {
      if (!editMode) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;
      const origScale = layout[key].scale;
      el.classList.add("dragging-part");

      const onMove = (mv: PointerEvent): void => {
        const dx = mv.clientX - startX;
        const dy = mv.clientY - startY;
        const delta = (dx + dy) * 0.5;
        layout[key].scale = Math.max(0.6, Math.min(1.5, origScale + delta / 180));
        applyPart(key);
        if (key === "visualizer") onPartResize?.();
      };
      const onUp = (): void => {
        el.classList.remove("dragging-part");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        saveLayout(layout);
        onPartResize?.();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    applyPart(key);
  }

  window.addEventListener("resize", () => {
    for (const k of keys) applyPart(k);
  });

  function renderAddDropdown(): void {
    addDropdown.innerHTML = `<div class="modal-header"><span>UI Parts</span></div>`;
    for (const key of keys) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "modal-row";
      const isHidden = layout[key].hidden;
      btn.innerHTML = `
        <span class="row-meta"><span class="row-title">${PART_LABELS[key]}</span></span>
        <span class="row-pill">${isHidden ? "Add" : "Shown"}</span>
      `;
      btn.addEventListener("click", () => {
        layout[key].hidden = !layout[key].hidden;
        applyPart(key);
        saveLayout(layout);
        renderAddDropdown();
      });
      addDropdown.appendChild(btn);
    }

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "modal-row";
    resetBtn.innerHTML = `
      <span class="row-meta"><span class="row-title">Reset Grid Layout</span></span>
      <span class="row-pill">Reset</span>
    `;
    resetBtn.addEventListener("click", () => {
      controller.resetLayout();
      addDropdown.classList.remove("open");
    });
    addDropdown.appendChild(resetBtn);
  }

  const controller: GridEditorController = {
    toggleEditMode(): boolean {
      editMode = !editMode;
      if (editMode) removeMode = false;
      document.body.classList.toggle("edit-mode", editMode);
      document.body.classList.toggle("remove-mode", removeMode);
      onToast(editMode ? "Grid Edit Mode ON (drag parts or white handles)" : "Grid Edit Mode OFF");
      return editMode;
    },

    toggleRemoveMode(): boolean {
      removeMode = !removeMode;
      if (removeMode) editMode = false;
      document.body.classList.toggle("remove-mode", removeMode);
      document.body.classList.toggle("edit-mode", editMode);
      onToast(removeMode ? "Remove Mode ON (click any part to hide)" : "Remove Mode OFF");
      return removeMode;
    },

    toggleAddDropdown(anchor: HTMLElement): void {
      const isOpen = addDropdown.classList.toggle("open");
      if (isOpen) {
        renderAddDropdown();
        const rect = anchor.getBoundingClientRect();
        addDropdown.style.left = `${Math.max(10, rect.left)}px`;
        addDropdown.style.top = `${rect.bottom + 8}px`;
      }
    },

    resetLayout(): void {
      layout = defaultLayout();
      for (const k of keys) applyPart(k);
      saveLayout(layout);
      onToast("Grid layout reset");
    },

    closeDropdown(): void {
      addDropdown.classList.remove("open");
    },
  };

  return controller;
}
