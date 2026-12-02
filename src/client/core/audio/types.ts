export type PlaybackPhase =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'seeking'
  | 'pausing'
  | 'ended'
  | 'error'
  | 'closed';

export type AudioContextStatus = 'not-created' | 'suspended' | 'running' | 'interrupted' | 'closed';

export interface AudioTrackSource {
  id: string;
  url: string;
  durationHint?: number;
}

export interface AudioEngineError {
  code: 'unsupported' | 'autoplay-blocked' | 'decode' | 'network' | 'aborted' | 'unknown';
  message: string;
  cause?: unknown;
}

export interface PlaybackSnapshot {
  trackId: string | null;
  phase: PlaybackPhase;
  position: number;
  duration: number;
  volume: number;
  canSeek: boolean;
  contextState: AudioContextStatus;
  needsUserGesture: boolean;
  error?: AudioEngineError;
}

export interface LoadOptions {
  autoplay?: boolean;
  startAt?: number;
}

export interface FadeOptions {
  durationMs: number;
}

export interface EqualizerBand {
  frequency: number;
  gainDb: number;
  q?: number;
}

export interface AudioEngine {
  getSnapshot(): PlaybackSnapshot;
  subscribe(listener: (snapshot: PlaybackSnapshot) => void): () => void;

  unlock(): Promise<void>;
  load(track: AudioTrackSource, options?: LoadOptions): Promise<void>;
  play(): Promise<void>;
  pause(options?: FadeOptions): Promise<void>;
  stop(): void;
  seek(seconds: number): Promise<void>;

  setVolume(volume: number, fadeMs?: number): void;
  setFadeEnabled(enabled: boolean): void;
  setEqualizer(bands: readonly EqualizerBand[] | null): void;
  getAnalyserNode(): AnalyserNode | null;

  dispose(): Promise<void>;
}

export interface AudioEngineOptions {
  contextFactory?: () => AudioContext;
  mediaElementFactory?: () => HTMLAudioElement;
  fadeDurationMs?: number;
}
