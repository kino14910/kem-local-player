import { MediaSourceSession } from './media-source.ts';
import { ProcessingGraph } from './processing-graph.ts';
import type {
  AudioContextStatus,
  AudioEngine,
  AudioEngineError,
  AudioEngineOptions,
  AudioTrackSource,
  EqualizerBand,
  FadeOptions,
  LoadOptions,
  PlaybackSnapshot,
} from './types.ts';

const initialSnapshot: PlaybackSnapshot = {
  trackId: null,
  phase: 'idle',
  position: 0,
  duration: 0,
  volume: 0.8,
  canSeek: false,
  contextState: 'not-created',
  needsUserGesture: false,
};

function abortError() {
  if (typeof DOMException === 'function') return new DOMException('Playback command superseded', 'AbortError');
  const error = new Error('Playback command superseded');
  error.name = 'AbortError';
  return error;
}

function toEngineError(cause: unknown): AudioEngineError {
  if (typeof DOMException === 'function' && cause instanceof DOMException) {
    if (cause.name === 'NotAllowedError') {
      return { code: 'autoplay-blocked', message: '需要用户交互后才能播放', cause };
    }
    if (cause.name === 'AbortError') return { code: 'aborted', message: '播放命令已取消', cause };
    if (cause.name === 'NotSupportedError') {
      return { code: 'unsupported', message: '当前环境不支持该音频', cause };
    }
  }
  if (cause instanceof Error && cause.name === 'NotAllowedError') {
    return { code: 'autoplay-blocked', message: '需要用户交互后才能播放', cause };
  }
  if (cause instanceof Error && cause.name === 'AbortError') {
    return { code: 'aborted', message: '播放命令已取消', cause };
  }
  if (cause instanceof Error && cause.name === 'NotSupportedError') {
    return { code: 'unsupported', message: '当前环境不支持该音频', cause };
  }
  return { code: 'unknown', message: cause instanceof Error ? cause.message : '音频播放失败', cause };
}

function toContextStatus(state: AudioContextState): AudioContextStatus {
  return state === 'closed' || state === 'running' || state === 'suspended' || state === 'interrupted'
    ? state
    : 'suspended';
}

function mediaError(error: MediaError | null): AudioEngineError {
  if (!error) return { code: 'unknown', message: '音频加载失败' };
  if (error.code === 1) return { code: 'aborted', message: '音频加载已取消' };
  if (error.code === 2) return { code: 'network', message: '音频文件读取失败' };
  if (error.code === 3) return { code: 'decode', message: '音频解码失败' };
  return { code: 'unsupported', message: '当前环境不支持该音频格式' };
}

export class WebAudioEngine implements AudioEngine {
  private snapshot: PlaybackSnapshot = { ...initialSnapshot };
  private readonly listeners = new Set<(snapshot: PlaybackSnapshot) => void>();
  private readonly options: Required<Pick<AudioEngineOptions, 'fadeDurationMs'>> &
    Pick<AudioEngineOptions, 'contextFactory' | 'mediaElementFactory'>;

  private context: AudioContext | undefined;
  private media: HTMLAudioElement | undefined;
  private session: MediaSourceSession | undefined;
  private graph: ProcessingGraph | undefined;
  private currentTrack: AudioTrackSource | undefined;
  private generation = 0;
  private disposed = false;
  private releasing = false;
  private fadeEnabled = true;
  private fadeTimer: ReturnType<typeof setTimeout> | undefined;
  private resolveFade: ((completed: boolean) => void) | undefined;
  private cancelMetadata: (() => void) | undefined;
  private equalizer: readonly EqualizerBand[] | null = null;
  private acceptMediaEvents = false;
  private readonly mediaListeners: Array<[string, EventListener]> = [];

  constructor(options: AudioEngineOptions = {}) {
    this.options = {
      contextFactory: options.contextFactory,
      mediaElementFactory: options.mediaElementFactory,
      fadeDurationMs: options.fadeDurationMs ?? 500,
    };
  }

  getSnapshot(): PlaybackSnapshot {
    return { ...this.snapshot };
  }

  subscribe(listener: (snapshot: PlaybackSnapshot) => void) {
    if (this.disposed) {
      listener(this.getSnapshot());
      return () => {};
    }
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  async unlock() {
    if (this.disposed) return;
    try {
      const context = this.ensureContext();
      if (context.state === 'suspended') await context.resume();
      if (this.disposed) return;
      this.patch({
        contextState: toContextStatus(context.state),
        needsUserGesture: context.state !== 'running',
      });
    } catch (error) {
      if (this.disposed) return;
      this.patch({
        needsUserGesture: true,
        error: toEngineError(error),
      });
    }
  }

  async load(track: AudioTrackSource, options: LoadOptions = {}) {
    if (this.disposed) return;
    const revision = ++this.generation;
    this.cancelPending();
    const requestedStart = options.startAt ?? 0;
    const startAt = Number.isFinite(requestedStart) ? Math.max(0, requestedStart) : 0;

    try {
      const { context, session, graph } = this.ensureRuntime();
      this.patch({
        trackId: track.id,
        phase: 'loading',
        position: startAt,
        duration: track.durationHint ?? 0,
        canSeek: false,
        error: undefined,
      });

      if (this.currentTrack && this.fadeEnabled && session.media.paused === false && this.options.fadeDurationMs > 0) {
        await this.fadeTrackGain(0, this.options.fadeDurationMs, revision);
        if (revision !== this.generation) return;
      }

      this.acceptMediaEvents = false;
      this.currentTrack = track;
      session.load(track.url);
      this.acceptMediaEvents = true;
      await this.waitForMetadata(revision);
      if (revision !== this.generation || this.disposed) return;

      const duration = this.readDuration(track);
      if (startAt > 0 && duration > 0) session.media.currentTime = Math.min(startAt, duration);
      graph.resetTrackGain();
      this.patch({
        phase: session.media.paused ? 'ready' : 'playing',
        position: session.media.currentTime || startAt,
        duration,
        canSeek: this.canSeek(duration),
        contextState: toContextStatus(context.state),
      });

      if (options.autoplay !== false) await this.playInternal(revision, this.fadeEnabled);
    } catch (error) {
      if (revision !== this.generation || this.disposed) return;
      this.handleError(toEngineError(error));
    }
  }

  async play() {
    if (this.disposed || !this.currentTrack) return;
    if (this.snapshot.phase === 'loading') {
      await this.load(this.currentTrack, { autoplay: true, startAt: this.snapshot.position });
      return;
    }
    const revision = ++this.generation;
    this.cancelPending();
    try {
      await this.playInternal(revision, this.fadeEnabled);
    } catch (error) {
      if (revision === this.generation) this.handleError(toEngineError(error));
    }
  }

  async pause(options: FadeOptions = { durationMs: this.options.fadeDurationMs }) {
    if (this.disposed) return;
    const revision = ++this.generation;
    this.cancelPending();
    if (!this.session || !this.currentTrack || this.session.media.paused) {
      this.patch({ phase: 'paused', needsUserGesture: false });
      return;
    }

    this.patch({ phase: 'pausing' });
    if (this.fadeEnabled && this.context?.state === 'running' && options.durationMs > 0) {
      await this.fadeTrackGain(0, options.durationMs, revision);
      if (revision !== this.generation) return;
    }
    if (!this.session || !this.currentTrack) return;
    this.session.media.pause();
    this.patch({ phase: 'paused', position: this.readPosition() });
  }

  stop() {
    if (this.disposed) return;
    this.generation += 1;
    this.cancelPending();
    this.releaseMedia();
    this.currentTrack = undefined;
    this.graph?.resetTrackGain();
    this.patch({
      trackId: null,
      phase: 'idle',
      position: 0,
      duration: 0,
      canSeek: false,
      error: undefined,
    });
  }

  async seek(seconds: number) {
    if (this.disposed || !this.session || !this.currentTrack || !Number.isFinite(seconds)) return;
    const duration = this.readDuration(this.currentTrack);
    if (!this.canSeek(duration)) return;
    this.cancelPending();
    const target = Math.max(0, Math.min(seconds, duration));
    this.session.media.currentTime = target;
    this.patch({ phase: 'seeking', position: target, duration, canSeek: true });
  }

  setVolume(volume: number, fadeMs = 0) {
    if (this.disposed || !Number.isFinite(volume)) return;
    const value = Math.max(0, Math.min(1, volume));
    this.patch({ volume: value });
    this.graph?.setVolume(value, fadeMs);
  }

  setFadeEnabled(enabled: boolean) {
    this.fadeEnabled = enabled;
    if (!enabled) {
      this.cancelFade();
      this.graph?.resetTrackGain();
    }
  }

  setEqualizer(bands: readonly EqualizerBand[] | null) {
    this.equalizer = bands;
    this.graph?.setEqualizer(bands);
  }

  getAnalyserNode() {
    return this.graph?.analyser ?? null;
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    this.acceptMediaEvents = false;
    this.cancelPending();
    if (this.context) this.context.onstatechange = null;
    for (const [type, listener] of this.mediaListeners) this.media?.removeEventListener(type, listener);
    this.mediaListeners.length = 0;
    this.releaseMedia();
    this.session?.dispose();
    this.graph?.dispose();
    const context = this.context;
    this.currentTrack = undefined;
    this.context = undefined;
    this.graph = undefined;
    this.session = undefined;
    this.media = undefined;
    if (context && context.state !== 'closed') await context.close().catch(() => {});
    this.patch({ phase: 'closed', contextState: 'closed', canSeek: false, trackId: null });
    this.listeners.clear();
  }

  private ensureContext(): AudioContext {
    if (this.context && this.context.state !== 'closed') return this.context;
    const Factory = this.options.contextFactory ?? (() => new AudioContext({ latencyHint: 'playback' }));
    if (typeof Factory !== 'function') throw new Error('Web Audio API is unavailable');
    const context = Factory();
    this.context = context;
    context.onstatechange = () => {
      if (this.context !== context) return;
      this.patch({
        contextState: toContextStatus(context.state),
        needsUserGesture: context.state === 'suspended' || context.state === 'interrupted',
      });
    };
    this.patch({ contextState: toContextStatus(context.state) });
    return context;
  }

  private ensureRuntime() {
    const context = this.ensureContext();
    if (!this.media) {
      this.media = this.options.mediaElementFactory
        ? this.options.mediaElementFactory()
        : document.createElement('audio');
      this.bindMediaEvents();
    }
    if (!this.session) this.session = new MediaSourceSession(this.media, context.createMediaElementSource(this.media));
    if (!this.graph) {
      this.graph = new ProcessingGraph(context, this.session.source);
      this.graph.setVolume(this.snapshot.volume);
      this.graph.setEqualizer(this.equalizer);
    }
    this.session.resume();
    return { context, session: this.session, graph: this.graph };
  }

  private bindMediaEvents() {
    if (!this.media) return;
    const listen = (type: string, listener: EventListener) => {
      const guarded: EventListener = (event) => {
        if (this.acceptMediaEvents) listener(event);
      };
      this.media?.addEventListener(type, guarded);
      this.mediaListeners.push([type, guarded]);
    };
    listen('loadedmetadata', () => this.updateMediaSnapshot());
    listen('durationchange', () => this.updateMediaSnapshot());
    listen('timeupdate', () => this.patch({ position: this.readPosition() }));
    listen('seeking', () => this.patch({ phase: 'seeking' }));
    listen('seeked', () => {
      this.patch({
        phase: this.media?.paused === false ? 'playing' : 'paused',
        position: this.readPosition(),
      });
    });
    listen('waiting', () => {
      if (this.media?.paused === false) this.patch({ phase: 'buffering' });
    });
    listen('stalled', () => {
      if (this.media?.paused === false) this.patch({ phase: 'buffering' });
    });
    listen('playing', () => this.patch({ phase: 'playing', needsUserGesture: false, error: undefined }));
    listen('pause', () => {
      if (!this.releasing && this.snapshot.phase !== 'loading') this.patch({ phase: 'paused' });
    });
    listen('ended', () => {
      const duration = this.readDuration(this.currentTrack);
      this.patch({ phase: 'ended', position: duration, duration, canSeek: false });
    });
    listen('error', () => {
      if (this.media?.error) this.handleError(mediaError(this.media.error));
    });
  }

  private updateMediaSnapshot() {
    if (!this.media || !this.currentTrack) return;
    const duration = this.readDuration(this.currentTrack);
    this.patch({
      duration,
      position: this.readPosition(),
      canSeek: this.canSeek(duration),
    });
  }

  private waitForMetadata(revision: number) {
    const media = this.session?.media;
    if (!media || media.readyState >= 1) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const loaded = () => finish(true);
      const failed = () => finish(false, media.error);
      const cleanup = () => {
        media.removeEventListener('loadedmetadata', loaded);
        media.removeEventListener('error', failed);
        this.cancelMetadata = undefined;
      };
      const finish = (completed: boolean, error?: MediaError | null) => {
        cleanup();
        if (completed) resolve();
        else reject(error ? mediaError(error) : abortError());
      };
      this.cancelMetadata = () => finish(false);
      media.addEventListener('loadedmetadata', loaded);
      media.addEventListener('error', failed);
    });
  }

  private async playInternal(revision: number, fadeIn: boolean) {
    const context = this.ensureContext();
    const session = this.session;
    const graph = this.graph;
    if (!session || !graph || !this.currentTrack) return;
    if (context.state === 'suspended') await context.resume();
    if (revision !== this.generation || this.disposed) return;
    if (context.state !== 'running') {
      const error = new DOMException('AudioContext requires a user gesture', 'NotAllowedError');
      this.patch({ needsUserGesture: true, error: toEngineError(error) });
      throw error;
    }
    const fadeMs = fadeIn ? this.options.fadeDurationMs : 0;
    if (fadeMs > 0) graph.fadeTrackGain(0, 0);
    else graph.resetTrackGain();
    await session.media.play();
    if (revision !== this.generation || this.disposed) return;
    this.patch({
      phase: 'playing',
      position: this.readPosition(),
      contextState: toContextStatus(context.state),
      needsUserGesture: false,
      error: undefined,
    });
    if (fadeMs > 0) graph.fadeTrackGain(1, fadeMs);
  }

  private fadeTrackGain(target: number, durationMs: number, revision: number) {
    if (!this.graph || !this.context || durationMs <= 0) {
      this.graph?.fadeTrackGain(target, 0);
      return Promise.resolve(true);
    }
    this.graph.fadeTrackGain(target, durationMs);
    return new Promise<boolean>((resolve) => {
      this.resolveFade = resolve;
      this.fadeTimer = setTimeout(() => {
        this.fadeTimer = undefined;
        this.resolveFade = undefined;
        resolve(revision === this.generation);
      }, durationMs);
    });
  }

  private cancelFade() {
    if (this.fadeTimer !== undefined) clearTimeout(this.fadeTimer);
    this.fadeTimer = undefined;
    const resolve = this.resolveFade;
    this.resolveFade = undefined;
    resolve?.(false);
  }

  private cancelPending() {
    this.cancelMetadata?.();
    this.cancelMetadata = undefined;
    this.cancelFade();
  }

  private releaseMedia() {
    if (!this.session) return;
    this.acceptMediaEvents = false;
    this.releasing = true;
    this.session.release();
    this.releasing = false;
  }

  private readDuration(track = this.currentTrack) {
    const duration = this.media?.duration;
    return typeof duration === 'number' && Number.isFinite(duration) && duration > 0
      ? duration
      : Math.max(0, track?.durationHint ?? 0);
  }

  private readPosition() {
    const position = this.media?.currentTime ?? 0;
    return Number.isFinite(position) ? Math.max(0, position) : 0;
  }

  private canSeek(duration: number) {
    if (!this.media || duration <= 0) return false;
    return this.media.seekable?.length > 0;
  }

  private handleError(error: AudioEngineError) {
    this.patch({
      phase: error.code === 'aborted' ? 'paused' : 'error',
      error,
      needsUserGesture: error.code === 'autoplay-blocked',
    });
  }

  private patch(next: Partial<PlaybackSnapshot>) {
    const previous = this.snapshot;
    const updated = { ...previous, ...next };
    const unchanged = (Object.keys(updated) as Array<keyof PlaybackSnapshot>).every(
      (key) => Object.is(previous[key], updated[key]),
    );
    if (unchanged) return;
    this.snapshot = updated;
    for (const listener of this.listeners) listener(this.getSnapshot());
  }
}
