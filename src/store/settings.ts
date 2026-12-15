export type CoverStyle = "cdcase" | "vinyl3d" | "disc" | "circle" | "minimal";
export type LyricsStyle = "centered" | "cards" | "neon" | "minimal";
export type ControlsStyle = "default" | "capsule";
export type VisualizerStyle = "wave" | "dots" | "bars";

export interface AppSettings {
  readonly fontFamily: string;
  readonly fontSizePx: number;
  readonly blurFocus: boolean;
  readonly blurStrengthPx: number;
  readonly accentColor: string;
  readonly autoCoverColor: boolean;
  readonly coverStyle: CoverStyle;
  readonly lyricsStyle: LyricsStyle;
  readonly controlsStyle: ControlsStyle;
  readonly visualizerStyle: VisualizerStyle;
  readonly audioNorm: boolean;
  readonly loop: boolean;
  readonly shuffle: boolean;
  readonly volume: number;
  readonly directFallback: boolean;
}

const KEY_PREFIX = "ezlyrics_";

const DEFAULTS: AppSettings = {
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  fontSizePx: 26,
  blurFocus: true,
  blurStrengthPx: 5,
  accentColor: "#1db954",
  autoCoverColor: true,
  coverStyle: "cdcase",
  lyricsStyle: "centered",
  controlsStyle: "default",
  visualizerStyle: "wave",
  audioNorm: true,
  loop: false,
  shuffle: false,
  volume: 1,
  directFallback: true,
};

function readStr(key: string): string | null {
  try {
    return window.localStorage.getItem(KEY_PREFIX + key);
  } catch {
    return null;
  }
}

function writeStr(key: string, val: string): void {
  try {
    window.localStorage.setItem(KEY_PREFIX + key, val);
  } catch {
    // Ignore quota or privacy mode errors
  }
}

export function loadSettings(): AppSettings {
  const fontFamily = readStr("fontFamily") ?? DEFAULTS.fontFamily;
  const fsRaw = Number(readStr("fontSizePx"));
  const fontSizePx = Number.isFinite(fsRaw) && fsRaw >= 16 && fsRaw <= 40 ? fsRaw : DEFAULTS.fontSizePx;
  const blurRaw = readStr("blurFocus");
  const blurFocus = blurRaw === null ? DEFAULTS.blurFocus : blurRaw === "1";
  const blurStrRaw = Number(readStr("blurStrengthPx"));
  const blurStrengthPx =
    Number.isFinite(blurStrRaw) && blurStrRaw >= 0 && blurStrRaw <= 12 ? blurStrRaw : DEFAULTS.blurStrengthPx;
  const accentColor = readStr("accentColor") ?? DEFAULTS.accentColor;
  const autoColRaw = readStr("autoCoverColor");
  const autoCoverColor = autoColRaw === null ? DEFAULTS.autoCoverColor : autoColRaw === "1";

  const covRaw = readStr("coverStyle");
  const coverStyle: CoverStyle =
    covRaw === "vinyl3d" || covRaw === "disc" || covRaw === "circle" || covRaw === "minimal" || covRaw === "cdcase"
      ? covRaw
      : DEFAULTS.coverStyle;

  const lyrRaw = readStr("lyricsStyle");
  const lyricsStyle: LyricsStyle =
    lyrRaw === "cards" || lyrRaw === "neon" || lyrRaw === "minimal" || lyrRaw === "centered"
      ? lyrRaw
      : DEFAULTS.lyricsStyle;

  const ctrlRaw = readStr("controlsStyle");
  const controlsStyle: ControlsStyle = ctrlRaw === "capsule" ? "capsule" : "default";

  const visRaw = readStr("visualizerStyle");
  const visualizerStyle: VisualizerStyle =
    visRaw === "dots" || visRaw === "bars" || visRaw === "wave" ? visRaw : DEFAULTS.visualizerStyle;

  const normRaw = readStr("audioNorm");
  const audioNorm = normRaw === null ? DEFAULTS.audioNorm : normRaw === "1";

  const loop = readStr("loop") === "1";
  const shuffle = readStr("shuffle") === "1";
  const volStr = readStr("volume");
  const volRaw = volStr !== null && volStr.trim() !== "" ? Number(volStr) : Number.NaN;
  const volume = Number.isFinite(volRaw) && volRaw > 0 && volRaw <= 1 ? volRaw : DEFAULTS.volume;
  const directRaw = readStr("directFallback");
  const directFallback = directRaw === null ? DEFAULTS.directFallback : directRaw === "1";

  return {
    fontFamily,
    fontSizePx,
    blurFocus,
    blurStrengthPx,
    accentColor,
    autoCoverColor,
    coverStyle,
    lyricsStyle,
    controlsStyle,
    visualizerStyle,
    audioNorm,
    loop,
    shuffle,
    volume,
    directFallback,
  };
}

export function saveSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
  if (typeof value === "boolean") {
    writeStr(key, value ? "1" : "0");
  } else {
    writeStr(key, String(value));
  }
}
