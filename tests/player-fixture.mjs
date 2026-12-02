/** Shared fixtures for Player API tests. */
import { PlayerService } from '../src/client/core/player-service.ts';

export function fakeEngine() {
  const listeners = new Set();
  let snapshot = {
    trackId: null,
    phase: 'idle',
    position: 0,
    duration: 0,
    volume: 0.8,
    canSeek: false,
    contextState: 'running',
    needsUserGesture: false,
  };
  const emit = () => {
    for (const listener of [...listeners]) listener({ ...snapshot });
  };
  return {
    loads: [],
    volumes: [],
    seeks: [],
    paused: 0,
    stopped: 0,
    disposed: false,
    getSnapshot: () => ({ ...snapshot }),
    subscribe(listener) {
      listeners.add(listener);
      listener({ ...snapshot });
      return () => listeners.delete(listener);
    },
    async unlock() {},
    async load(track, options = {}) {
      this.loads.push({ track, options });
      snapshot = {
        ...snapshot,
        trackId: track.id,
        phase: options.autoplay === false ? 'ready' : 'playing',
        position: options.startAt ?? 0,
        duration: track.durationHint ?? 0,
        canSeek: true,
        error: undefined,
      };
      emit();
    },
    async play() {
      snapshot = { ...snapshot, phase: 'playing', error: undefined };
      emit();
    },
    finish() {
      snapshot = { ...snapshot, phase: 'ended', position: snapshot.duration };
      emit();
    },
    async pause() {
      this.paused += 1;
      snapshot = { ...snapshot, phase: 'paused', position: snapshot.position };
      emit();
    },
    stop() {
      this.stopped += 1;
      snapshot = {
        ...snapshot,
        trackId: null,
        phase: 'idle',
        position: 0,
        duration: 0,
        canSeek: false,
        error: undefined,
      };
      emit();
    },
    async seek(seconds) {
      this.seeks.push(seconds);
      snapshot = { ...snapshot, phase: 'paused', position: seconds };
      emit();
    },
    setVolume(volume) {
      this.volumes.push(volume);
      snapshot = { ...snapshot, volume };
    },
    setFadeEnabled() {},
    setEqualizer() {},
    getAnalyserNode: () => null,
    async dispose() {
      this.disposed = true;
      snapshot = { ...snapshot, phase: 'closed', contextState: 'closed' };
      emit();
      listeners.clear();
    },
  };
}

export function makeTrack(id, overrides = {}) {
  return {
    id,
    name: `${id}.mp3`,
    title: `Title ${id}`,
    artist: 'artist',
    album: 'album',
    duration: 120,
    url: `blob:${id}`,
    // Authorized source bytes: the public `source` handle only exists when the
    // track really has a file behind it.
    file: new File([`bytes:${id}`], `${id}.mp3`, { type: 'audio/mpeg' }),
    ...overrides,
  };
}

/** Hydrate the queue the way the renderer does after an import. */
export function hydrate(service, tracks, current = 0, patch = {}) {
  service.setState({
    ...service.getState(),
    tracks,
    current,
    status: tracks.length ? 'paused' : 'idle',
    duration: tracks[current]?.duration ?? 0,
    position: 0,
    ...patch,
  });
}

export function createService({ engine } = {}) {
  let id = 0;
  let now = 0;
  const engines = [];
  const service = new PlayerService({
    createId: () => `id-${++id}`,
    now: () => now,
    createAudioEngine: () => {
      const instance = engine ?? fakeEngine();
      engines.push(instance);
      return instance;
    },
  });
  return {
    service,
    engines,
    advance(ms) {
      now += ms;
    },
  };
}
