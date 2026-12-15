export type WindowMode = "expanded" | "compact" | "mini";

interface ModeDimensions {
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
}

// Exact desktop EZ Lyrics Player dimensions from app.py
const MODE_SIZES: Readonly<Record<WindowMode, ModeDimensions>> = {
  expanded: { width: 960, height: 580, durationMs: 280 },
  compact: { width: 380, height: 620, durationMs: 280 },
  mini: { width: 360, height: 136, durationMs: 320 },
};

export interface WindowModeController {
  getMode(): WindowMode;
  isStandalonePwa(): boolean;
  setMode(mode: WindowMode, userTriggered?: boolean): void;
  toggleCompact(): WindowMode;
  toggleMini(): WindowMode;
  applyAutoForLyrics(hasLyrics: boolean): void;
}

export function createWindowModeController(onAfterTransition?: () => void): WindowModeController {
  let currentMode: WindowMode = "expanded";
  let lastNonMiniMode: "expanded" | "compact" = "expanded";
  let userPinnedCompact = false;
  let animFrameId = 0;

  function isStandalonePwa(): boolean {
    if (typeof window === "undefined") return false;
    const standalone = window.matchMedia("(display-mode: standalone)").matches;
    const wco = window.matchMedia("(display-mode: window-controls-overlay)").matches;
    return standalone || wco;
  }

  function animatePwaWindow(targetW: number, targetH: number, durationMs: number): void {
    if (!isStandalonePwa()) return;
    if (document.fullscreenElement) return;

    // Skip if window is maximized across nearly the entire available screen
    const availW = window.screen.availWidth || 1920;
    const availH = window.screen.availHeight || 1080;
    if (window.outerWidth >= availW - 8 && window.outerHeight >= availH - 8) {
      return;
    }

    if (animFrameId) {
      window.cancelAnimationFrame(animFrameId);
      animFrameId = 0;
    }

    const startW = window.outerWidth || targetW;
    const startH = window.outerHeight || targetH;
    if (Math.abs(startW - targetW) < 4 && Math.abs(startH - targetH) < 4) {
      return;
    }

    const t0 = performance.now();
    const step = (now: number): void => {
      const progress = Math.min(1, (now - t0) / durationMs);
      // Cubic ease-out matching desktop EZ Lyrics window animation
      const ease = 1 - Math.pow(1 - progress, 3);
      const curW = Math.round(startW + (targetW - startW) * ease);
      const curH = Math.round(startH + (targetH - startH) * ease);
      try {
        window.resizeTo(curW, curH);
      } catch {
        animFrameId = 0;
        return;
      }
      if (progress < 1) {
        animFrameId = window.requestAnimationFrame(step);
      } else {
        animFrameId = 0;
        onAfterTransition?.();
      }
    };
    animFrameId = window.requestAnimationFrame(step);
  }

  function applyBodyClass(mode: WindowMode): void {
    document.body.classList.remove("mode-expanded", "mode-compact", "mode-mini");
    document.body.classList.add(`mode-${mode}`);
  }

  function setMode(mode: WindowMode, userTriggered = false): void {
    if (mode !== "mini") {
      lastNonMiniMode = mode;
      if (userTriggered) {
        userPinnedCompact = mode === "compact";
      }
    }
    currentMode = mode;
    applyBodyClass(mode);

    const spec = MODE_SIZES[mode];
    animatePwaWindow(spec.width, spec.height, spec.durationMs);
    window.setTimeout(() => onAfterTransition?.(), spec.durationMs + 40);
  }

  // Initialize body mode class and initial standalone PWA sizing
  applyBodyClass(currentMode);
  if (isStandalonePwa()) {
    window.setTimeout(() => {
      const spec = MODE_SIZES[currentMode];
      animatePwaWindow(spec.width, spec.height, 260);
    }, 180);
  }

  return {
    getMode(): WindowMode {
      return currentMode;
    },
    isStandalonePwa,
    setMode,
    toggleCompact(): WindowMode {
      const next: WindowMode = currentMode === "compact" ? "expanded" : "compact";
      setMode(next, true);
      return next;
    },
    toggleMini(): WindowMode {
      const next: WindowMode = currentMode === "mini" ? lastNonMiniMode : "mini";
      setMode(next, false);
      return next;
    },
    applyAutoForLyrics(hasLyrics: boolean): void {
      if (currentMode === "mini") {
        lastNonMiniMode = hasLyrics ? "expanded" : "compact";
        return;
      }
      if (userPinnedCompact) return;
      const target: WindowMode = hasLyrics ? "expanded" : "compact";
      if (target !== currentMode) {
        setMode(target, false);
      }
    },
  };
}
