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

interface YTPlayerInstance {
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
  setVolume(volume: number): void;
  unMute(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getIframe?(): HTMLIFrameElement;
  loadVideoById(videoId: string): void;
  destroy(): void;
}

interface YTGlobal {
  readonly Player: new (
    el: HTMLElement | string,
    opts: {
      readonly host?: string;
      readonly width?: string | number;
      readonly height?: string | number;
      readonly videoId?: string;
      readonly playerVars?: Readonly<Record<string, number | string>>;
      readonly events?: {
        readonly onReady?: () => void;
        readonly onStateChange?: (ev: { readonly data: number }) => void;
        readonly onError?: (ev: { readonly data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

let ytApiPromise: Promise<YTGlobal | null> | null = null;

function loadYoutubeIframeApi(): Promise<YTGlobal | null> {
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      resolve(null);
      return;
    }
    const win = window as unknown as {
      YT?: YTGlobal;
      onYouTubeIframeAPIReady?: () => void;
    };
    if (win.YT && typeof win.YT.Player === "function") {
      resolve(win.YT);
      return;
    }
    const prevReady = win.onYouTubeIframeAPIReady;
    const timer = window.setTimeout(() => resolve(win.YT ?? null), 8000);
    win.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer);
      if (typeof prevReady === "function") prevReady();
      resolve(win.YT ?? null);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return ytApiPromise;
}

export function createAudioEngine(): AudioEngine {
  const audio = new Audio();
  audio.preload = "metadata";
  audio.crossOrigin = "anonymous";

  // Separate unattached element for opt-in direct external URLs lacking CORS headers
  const directAudio = new Audio();
  directAudio.preload = "metadata";
  let mode: "local" | "direct" | "youtube" = "local";

  let ytPlayer: YTPlayerInstance | null = null;
  let ytReady = false;
  let ytPlaying = false;
  let ytCandidateIds: string[] = [];
  let ytCandidateIdx = 0;
  let ytHostDiv: HTMLDivElement | null = null;
  let ytReadyPromise: Promise<void> | null = null;

  function activeEl(): HTMLAudioElement {
    return mode === "direct" ? directAudio : audio;
  }

  async function ensureYoutubePlayer(rawIds: string): Promise<void> {
    ytCandidateIds = rawIds
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length === 11);
    ytCandidateIdx = 0;
    const firstId = ytCandidateIds[0];
    if (!firstId) return;

    if (ytPlayer && ytReady) {
      ytPlayer.loadVideoById(firstId);
      ytPlayer.unMute();
      ytPlayer.setVolume(Math.round(audio.volume * 100));
      ytPlayer.playVideo();
      return;
    }

    const YT = await loadYoutubeIframeApi();
    if (!YT || typeof document === "undefined") return;

    if (!ytHostDiv) {
      ytHostDiv = document.createElement("div");
      ytHostDiv.id = "ezYtAudioHost";
      // Must be in-viewport and >= 200x200 so Chrome and YouTube do not block/throttle iframe playback
      ytHostDiv.style.cssText =
        "position:fixed;bottom:0;right:0;width:200px;height:200px;opacity:0.001;z-index:-1;pointer-events:none;overflow:hidden;";
      const inner = document.createElement("div");
      ytHostDiv.appendChild(inner);
      document.body.appendChild(ytHostDiv);

      ytReadyPromise = new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 4000);
        ytPlayer = new YT.Player(inner, {
          host: "https://www.youtube-nocookie.com",
          width: 200,
          height: 200,
          videoId: firstId,
          playerVars: {
            autoplay: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            playsinline: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              window.clearTimeout(timer);
              ytReady = true;
              const iframe = ytPlayer?.getIframe?.();
              if (iframe) {
                iframe.setAttribute("allow", "autoplay; encrypted-media");
              }
              ytPlayer?.unMute();
              ytPlayer?.setVolume(Math.round(audio.volume * 100));
              if (mode === "youtube") {
                ytPlayer?.playVideo();
              }
              emitState();
              resolve();
            },
            onStateChange: (ev) => {
              if (mode !== "youtube") return;
              // YT.PlayerState: 0 = ENDED, 1 = PLAYING, 2 = PAUSED
              ytPlaying = ev.data === 1;
              emitState();
              if (ev.data === 0) {
                for (const cb of endedListeners) cb();
              }
            },
            onError: () => {
              if (mode !== "youtube") return;
              ytCandidateIdx += 1;
              const nextId = ytCandidateIds[ytCandidateIdx];
              if (nextId && ytPlayer && ytReady) {
                ytPlayer.loadVideoById(nextId);
                ytPlayer.playVideo();
              }
            },
          },
        });
      });
      await ytReadyPromise;
    } else if (ytReadyPromise) {
      await ytReadyPromise;
      if (ytPlayer && ytReady) {
        ytPlayer.loadVideoById(firstId);
        ytPlayer.unMute();
        ytPlayer.setVolume(Math.round(audio.volume * 100));
        ytPlayer.playVideo();
      }
    }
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
    if (mode === "youtube") {
      const cur = ytPlayer && ytReady ? ytPlayer.getCurrentTime() : 0;
      const dur = ytPlayer && ytReady ? ytPlayer.getDuration() : 0;
      return {
        playing: ytPlaying,
        currentTime: Number.isFinite(cur) ? cur : 0,
        duration: Number.isFinite(dur) && dur > 0 ? dur : 0,
        volume: audio.volume,
        ready: ytReady,
      };
    }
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
      if (ytPlayer && ytReady) {
        ytPlayer.unMute();
        ytPlayer.setVolume(Math.round(audio.volume * 100));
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
      if (ytPlayer && ytReady) {
        try {
          ytPlayer.stopVideo();
        } catch {
          // Ignore
        }
      }
      ytPlaying = false;
      if (currentObjectUrl) {
        URL.revokeObjectURL(currentObjectUrl);
        currentObjectUrl = null;
      }
      if (source instanceof File) {
        mode = "local";
        currentObjectUrl = URL.createObjectURL(source);
        audio.src = currentObjectUrl;
        audio.load();
      } else if (source.startsWith("youtube:")) {
        mode = "youtube";
        const vidId = source.slice("youtube:".length).trim();
        await ensureYoutubePlayer(vidId);
      } else if (/^https?:\/\//i.test(source)) {
        mode = "direct";
        directAudio.volume = audio.volume;
        directAudio.src = source;
        directAudio.load();
      } else {
        mode = "local";
        audio.src = source;
        audio.load();
      }
      updateMediaSession(meta);
      emitState();
    },

    async play(): Promise<void> {
      if (mode === "youtube") {
        if (ytPlayer && ytReady) {
          ytPlayer.unMute();
          ytPlayer.setVolume(Math.round(audio.volume * 100));
          ytPlayer.playVideo();
          ytPlaying = true;
          emitState();
        }
        return;
      }
      const el = activeEl();
      if (mode === "local") {
        ensureGraph();
        if (ctx && ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
      }
      await el.play();
      if (mode === "local" && ctx && ctx.state === "suspended") {
        await ctx.resume().catch(() => {});
      }
      emitState();
    },

    pause(): void {
      if (mode === "youtube") {
        if (ytPlayer && ytReady) ytPlayer.pauseVideo();
        ytPlaying = false;
        emitState();
        return;
      }
      activeEl().pause();
      emitState();
    },

    async togglePlay(): Promise<boolean> {
      if (mode === "youtube") {
        if (ytPlaying) {
          engine.pause();
          return false;
        }
        await engine.play();
        return true;
      }
      if (activeEl().paused) {
        await engine.play();
        return true;
      }
      engine.pause();
      return false;
    },

    seek(seconds: number): void {
      if (mode === "youtube") {
        if (ytPlayer && ytReady) ytPlayer.seekTo(Math.max(0, seconds), true);
        emitState();
        return;
      }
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
      if (ytPlayer && ytReady) ytPlayer.setVolume(Math.round(v * 100));
      emitState();
    },

    getTime(): number {
      if (mode === "youtube") {
        const cur = ytPlayer && ytReady ? ytPlayer.getCurrentTime() : 0;
        return Number.isFinite(cur) ? cur : 0;
      }
      const el = activeEl();
      return Number.isFinite(el.currentTime) ? el.currentTime : 0;
    },

    getDuration(): number {
      if (mode === "youtube") {
        const dur = ytPlayer && ytReady ? ytPlayer.getDuration() : 0;
        return Number.isFinite(dur) && dur > 0 ? dur : 0;
      }
      const el = activeEl();
      return Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    },

    isPlaying(): boolean {
      if (mode === "youtube") return ytPlaying;
      const el = activeEl();
      return !el.paused && !el.ended && el.readyState >= 2;
    },

    getFftBands(): Float32Array {
      if ((mode === "direct" || mode === "youtube") && engine.isPlaying()) {
        // Gentle synthetic pulse when playing unattached direct/YouTube fallback stream
        const t = performance.now() * 0.0045;
        for (let i = 0; i < 8; i++) {
          smoothBands[i] = 0.22 + 0.18 * Math.abs(Math.sin(t + i * 0.72));
        }
        curPeak = 0.38;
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
