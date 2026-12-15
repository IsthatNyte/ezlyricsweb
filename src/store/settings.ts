export interface AppSettings {
  readonly fontFamily: string;
  readonly fontSizePx: number;
  readonly blurFocus: boolean;
  readonly accentColor: string;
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
  accentColor: "#1db954",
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
  const accentColor = readStr("accentColor") ?? DEFAULTS.accentColor;
  const loop = readStr("loop") === "1";
  const shuffle = readStr("shuffle") === "1";
  const volStr = readStr("volume");
  const volRaw = volStr !== null && volStr.trim() !== "" ? Number(volStr) : Number.NaN;
  const volume = Number.isFinite(volRaw) && volRaw > 0 && volRaw <= 1 ? volRaw : DEFAULTS.volume;
  const directRaw = readStr("directFallback");
  const directFallback = directRaw === null ? DEFAULTS.directFallback : directRaw === "1";

  return { fontFamily, fontSizePx, blurFocus, accentColor, loop, shuffle, volume, directFallback };
}

export function saveSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
  if (typeof value === "boolean") {
    writeStr(key, value ? "1" : "0");
  } else {
    writeStr(key, String(value));
  }
}
