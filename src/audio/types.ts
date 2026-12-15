export interface AudioTrackMeta {
  readonly title: string;
  readonly artist: string;
  readonly album?: string;
  readonly artworkUrl?: string;
}

export interface AudioEngineState {
  readonly playing: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly volume: number;
  readonly ready: boolean;
}

export interface AudioEngine {
  loadSource(source: string | File, meta?: AudioTrackMeta): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  togglePlay(): Promise<boolean>;
  seek(seconds: number): void;
  setVolume(level: number): void;
  getTime(): number;
  getDuration(): number;
  isPlaying(): boolean;
  getFftBands(): Float32Array;
  getPeak(): number;
  setNormalization(enabled: boolean): void;
  setMediaHandlers(handlers: {
    readonly onNext?: () => void;
    readonly onPrev?: () => void;
  }): void;
  onStateChange(cb: (state: AudioEngineState) => void): () => void;
  onEnded(cb: () => void): () => void;
  dispose(): void;
}
