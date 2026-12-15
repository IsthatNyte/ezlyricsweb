import type { AudioEngine, AudioEngineState, AudioTrackMeta } from "./types";

const BAND_EDGES_HZ: readonly (readonly [number, number])[] = [
  [20, 65],
  [65, 160],
  [160, 400],
  [400, 1000],
  [1000, 2500],
  [2500, 5000],
  [5000, 10000],
  [10000, 20000],
];

const BAND_WEIGHTS: readonly number[] = [1.3, 1.22, 1.05, 1.0, 1.08, 1.2, 1.32, 1.4];

export function createAudioEngine(): AudioEngine {
  const audio = new Audio();
  audio.preload = "metadata";
  audio.crossOrigin = "anonymous";

  // Separate unattached element for opt-in direct external URLs lacking CORS headers
  const directAudio = new Audio();
  directAudio.preload = "metadata";
  let useDirect = false;

  function activeEl(): HTMLAudioElement {
    return useDirect ? directAudio : audio;
  }

  let ctx: AudioContext | null = null;
  let sourceNode: MediaElementAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let gainNode: GainNode | null = null;
  let freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));
  let currentObjectUrl: string | null = null;

  const smoothBands = new Float32Array(8).fill(0.05);
  let curPeak = 0;
  let rollingRms = 0.2;
  let normEnabled = true;

  const stateListeners = new Set<(state: AudioEngineState) => void>();
  const endedListeners = new Set<() => void>();

  function getSnapshot(): AudioEngineState {
    const el = activeEl();
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    return {
      playing: !el.paused && !el.ended && el.readyState >= 2,
      currentTime: Number.isFinite(el.currentTime) ? el.currentTime : 0,
      duration: dur,
      volume: el.volume,
      ready: el.readyState >= 1,
    };
  }

  function emitState(): void {
    const snap = getSnapshot();
    for (const cb of stateListeners) {
      cb(snap);
    }
  }

  function ensureGraph(): void {
    if (ctx) return;
    ctx = new AudioContext();
    sourceNode = ctx.createMediaElementSource(audio);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.72;
    gainNode = ctx.createGain();
    gainNode.gain.value = 1;

    sourceNode.connect(analyser);
    analyser.connect(gainNode);
    gainNode.connect(ctx.destination);
    freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
  }

  function unlockAudioOnGesture(): void {
    try {
      ensureGraph();
      if (ctx && ctx.state === "suspended") {
        void ctx.resume();
      }
    } catch {
      // Ignore until next user gesture
    }
  }

  if (typeof window !== "undefined") {
    window.addEventListener("pointerdown", unlockAudioOnGesture, { passive: true });
    window.addEventListener("keydown", unlockAudioOnGesture, { passive: true });
  }

  function updateMediaSession(meta?: AudioTrackMeta): void {
    if (!("mediaSession" in navigator) || !meta) return;
    const artwork: MediaImage[] = meta.artworkUrl
      ? [{ src: meta.artworkUrl, sizes: "512x512", type: "image/png" }]
      : [{ src: "./icons/logo.png", sizes: "512x512", type: "image/png" }];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title,
      artist: meta.artist,
      album: meta.album ?? "",
      artwork,
    });
  }

  for (const el of [audio, directAudio]) {
    el.addEventListener("play", emitState);
    el.addEventListener("playing", emitState);
    el.addEventListener("canplay", emitState);
    el.addEventListener("pause", emitState);
    el.addEventListener("loadedmetadata", emitState);
    el.addEventListener("durationchange", emitState);
    el.addEventListener("seeked", emitState);
    el.addEventListener("ended", () => {
      if (el !== activeEl()) return;
      emitState();
      for (const cb of endedListeners) {
        cb();
      }
    });
  }

  if ("mediaSession" in navigator) {
    navigator.mediaSession.setActionHandler("play", () => {
      void engine.play();
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      engine.pause();
    });
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") {
        engine.seek(details.seekTime);
      }
    });
  }

  const engine: AudioEngine = {
    async loadSource(source: string | File, meta?: AudioTrackMeta): Promise<void> {
      audio.pause();
      directAudio.pause();
      if (currentObjectUrl) {
        URL.revokeObjectURL(currentObjectUrl);
        currentObjectUrl = null;
      }
      if (source instanceof File) {
        useDirect = false;
        currentObjectUrl = URL.createObjectURL(source);
        audio.src = currentObjectUrl;
        audio.load();
      } else if (/^https?:\/\//i.test(source)) {
        useDirect = true;
        directAudio.volume = audio.volume;
        directAudio.src = source;
        directAudio.load();
      } else {
        useDirect = false;
        audio.src = source;
        audio.load();
      }
      updateMediaSession(meta);
      emitState();
    },

    async play(): Promise<void> {
      const el = activeEl();
      if (!useDirect) {
        ensureGraph();
        if (ctx && ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
      }
      await el.play();
      if (!useDirect && ctx && ctx.state === "suspended") {
        await ctx.resume().catch(() => {});
      }
      emitState();
    },

    pause(): void {
      activeEl().pause();
      emitState();
    },

    async togglePlay(): Promise<boolean> {
      if (activeEl().paused) {
        await engine.play();
        return true;
      }
      engine.pause();
      return false;
    },

    seek(seconds: number): void {
      const el = activeEl();
      const dur = engine.getDuration();
      const clamped = dur > 0 ? Math.max(0, Math.min(dur, seconds)) : Math.max(0, seconds);
      el.currentTime = clamped;
      emitState();
    },

    setVolume(level: number): void {
      const v = Math.max(0, Math.min(1, level));
      audio.volume = v;
      directAudio.volume = v;
      emitState();
    },

    getTime(): number {
      const el = activeEl();
      return Number.isFinite(el.currentTime) ? el.currentTime : 0;
    },

    getDuration(): number {
      const el = activeEl();
      return Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    },

    isPlaying(): boolean {
      const el = activeEl();
      return !el.paused && !el.ended && el.readyState >= 2;
    },

    getFftBands(): Float32Array {
      if (useDirect && engine.isPlaying()) {
        // Gentle synthetic pulse when playing unattached direct fallback stream
        const t = performance.now() * 0.004;
        for (let i = 0; i < 8; i++) {
          smoothBands[i] = 0.22 + 0.16 * Math.abs(Math.sin(t + i * 0.7));
        }
        curPeak = 0.36;
        return smoothBands;
      }
      if (!analyser || !ctx || !engine.isPlaying()) {
        for (let i = 0; i < 8; i++) {
          const prev = smoothBands[i] ?? 0.05;
          smoothBands[i] = Math.max(0.05, prev * 0.8 + 0.01);
        }
        curPeak *= 0.78;
        return smoothBands;
      }

      analyser.getByteFrequencyData(freqData);
      const binHz = ctx.sampleRate / analyser.fftSize;
      const maxBin = freqData.length - 1;

      let frameMax = 0;
      for (let i = 0; i < freqData.length; i++) {
        const v = (freqData[i] ?? 0) / 255;
        if (v > frameMax) frameMax = v;
      }

      let gain = 1.15;
      if (normEnabled && frameMax > 0.01) {
        const rate = frameMax > rollingRms ? 0.08 : 0.015;
        rollingRms = rollingRms * (1 - rate) + frameMax * rate;
        gain = Math.max(0.8, Math.min(2.4, 0.55 / Math.max(0.06, rollingRms)));
      }

      const targetPeak = Math.min(1, frameMax * gain);
      curPeak = targetPeak > curPeak ? targetPeak : curPeak * 0.74 + targetPeak * 0.26;

      for (let b = 0; b < 8; b++) {
        const edge = BAND_EDGES_HZ[b];
        if (!edge) continue;
        const lo = Math.max(1, Math.min(maxBin, Math.floor(edge[0] / binHz)));
        const hi = Math.max(lo, Math.min(maxBin, Math.ceil(edge[1] / binHz)));
        let sum = 0;
        let peak = 0;
        for (let bin = lo; bin <= hi; bin++) {
          const v = (freqData[bin] ?? 0) / 255;
          sum += v;
          if (v > peak) peak = v;
        }
        const avg = sum / (hi - lo + 1);
        const weight = BAND_WEIGHTS[b] ?? 1;
        const energy = Math.min(1, Math.max(0.05, Math.pow((avg * 0.45 + peak * 0.55) * gain * weight, 0.85)));
        const prev = smoothBands[b] ?? 0.05;
        const alpha = energy > prev ? 0.62 : 0.24;
        smoothBands[b] = prev * (1 - alpha) + energy * alpha;
      }

      return smoothBands;
    },

    getPeak(): number {
      return curPeak;
    },

    setNormalization(enabled: boolean): void {
      normEnabled = enabled;
    },

    setMediaHandlers(handlers): void {
      if (!("mediaSession" in navigator)) return;
      navigator.mediaSession.setActionHandler("nexttrack", handlers.onNext ?? null);
      navigator.mediaSession.setActionHandler("previoustrack", handlers.onPrev ?? null);
    },

    onStateChange(cb): () => void {
      stateListeners.add(cb);
      return () => {
        stateListeners.delete(cb);
      };
    },

    onEnded(cb): () => void {
      endedListeners.add(cb);
      return () => {
        endedListeners.delete(cb);
      };
    },

    dispose(): void {
      audio.pause();
      if (currentObjectUrl) {
        URL.revokeObjectURL(currentObjectUrl);
        currentObjectUrl = null;
      }
      audio.src = "";
      if (ctx) {
        void ctx.close();
        ctx = null;
      }
      stateListeners.clear();
      endedListeners.clear();
    },
  };

  return engine;
}
