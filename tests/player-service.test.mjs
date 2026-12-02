import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlayerService } from '../src/client/core/player-service.ts';
import { createPlayerApi } from '../src/client/services/player-api.ts';

function fakeEngine() {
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
    fade: [],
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
      snapshot = { ...snapshot, phase: 'paused' };
      emit();
    },
    stop() {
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
      snapshot = { ...snapshot, phase: 'paused', position: seconds };
      emit();
    },
    setVolume(volume) {
      this.volumes.push(volume);
      snapshot = { ...snapshot, volume };
      emit();
    },
    setFadeEnabled(enabled) {
      this.fade.push(enabled);
    },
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

function track(id) {
  return {
    id,
    name: `${id}.mp3`,
    title: id,
    artist: 'artist',
    album: 'album',
    duration: 120,
    url: `blob:${id}`,
    lyrics: [],
  };
}

function hydrate(service, tracks, current = 0) {
  service.setState({
    ...service.getState(),
    tracks,
    current,
    status: 'paused',
    duration: tracks[current]?.duration ?? 0,
  });
}

test('Core owns one engine and exposes stable clocks, events and stop semantics', async () => {
  let now = 0;
  let id = 0;
  let engineCount = 0;
  let engine;
  const service = new PlayerService({
    createId: () => `id-${++id}`,
    now: () => now,
    createAudioEngine: () => {
      engineCount += 1;
      engine = fakeEngine();
      return engine;
    },
  });
  service.setFadeEnabled(false);
  hydrate(service, [track('one'), track('two')]);

  const events = [];
  const subscription = service.subscribeEvents({ listener: (event) => events.push(event) });
  await service.playAt(0);
  assert.equal(engineCount, 1);
  assert.equal(engine.loads[0].track.id, 'one');
  assert.equal(service.getPlaybackState(), 'playing');

  now = 1_000;
  assert.equal(service.getClock().positionSeconds, 1);
  service.setMuted(true);
  now = 2_000;
  assert.equal(service.getClock().positionSeconds, 2);
  service.setMuted(false);

  await service.stop();
  assert.equal(service.getPlaybackState(), 'stopped');
  assert.equal(service.getState().position, 0);

  const sequences = events.map((event) => event.sequence);
  assert.deepEqual(sequences, [...sequences].sort((a, b) => a - b));
  assert.ok(events.some((event) => event.type === 'track.changed' && event.track.id === 'one'));
  assert.ok(events.some((event) => event.type === 'state.changed' && event.state === 'stopped'));
  assert.ok(events.every((event) => event.sessionId === service.getSnapshot().sessionId));

  subscription.unsubscribe();
  const eventCount = events.length;
  service.setVolume(0.3);
  assert.equal(events.length, eventCount);

  await service.playAt(1);
  assert.equal(engineCount, 1);
  await service.dispose();
  assert.equal(engine.disposed, true);
  assert.equal(service.getState().status, 'idle');

  hydrate(service, [track('one')]);
  await service.playAt(0);
  assert.equal(engineCount, 2);
  await service.dispose();
});

test('queue commands edit only the queue and keep the library intact', async () => {
  const revoked = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => revoked.push(url);
  const service = new PlayerService({
    createId: (() => {
      let value = 0;
      return () => `queue-${++value}`;
    })(),
    createAudioEngine: () => fakeEngine(),
  });
  const queueIds = () => service.getState().queue.map((entry) => entry.track.id);
  const libraryIds = () => service.getState().tracks.map((item) => item.id);
  try {
    service.setFadeEnabled(false);
    hydrate(service, [track('a'), track('b')]);

    await service.queue.add({ trackIds: ['a'], position: { kind: 'next' } });
    assert.deepEqual(queueIds(), ['a', 'a', 'b']);
    assert.deepEqual(libraryIds(), ['a', 'b']);
    assert.equal(service.getState().current, 0);

    await service.queue.moveByIndex(0, 2);
    assert.deepEqual(queueIds(), ['a', 'b', 'a']);
    assert.equal(service.getState().current, 2);

    await service.queue.remove({ trackIds: ['a'] });
    assert.deepEqual(queueIds(), ['b']);
    assert.deepEqual(libraryIds(), ['a', 'b']);
    assert.equal(service.getState().current, 0);
    assert.equal(service.getState().status, 'stopped');
    assert.deepEqual(revoked, [], 'queue edits never revoke library media');

    await service.queue.clear({ keepCurrent: true });
    assert.deepEqual(queueIds(), ['b']);
    await service.queue.clear();
    assert.deepEqual(queueIds(), []);
    assert.deepEqual(libraryIds(), ['a', 'b']);
    assert.equal(service.getState().current, -1);
    assert.equal(service.getState().status, 'idle');
  } finally {
    await service.dispose();
    if (originalRevoke === undefined) delete URL.revokeObjectURL;
    else URL.revokeObjectURL = originalRevoke;
  }
});

test('album playback queued order drives next/previous until library playback replaces it', async () => {
  let audio;
  const instance = new PlayerService({
    createAudioEngine: () => {
      audio = fakeEngine();
      return audio;
    },
  });
  const queueIds = () => instance.getState().queue.map((entry) => entry.track.id);
  hydrate(instance, [track('a'), track('b'), track('c'), track('d')]);
  try {
    await instance.playAlbum([2, 0]);
    assert.equal(instance.getState().current, 0, 'current indexes the queue, not the library');
    assert.equal(instance.getCurrentTrack()?.id, 'c');
    assert.deepEqual(queueIds(), ['c', 'a']);
    assert.equal(audio.loads.at(-1).track.id, 'c');

    await instance.next();
    assert.equal(audio.loads.at(-1).track.id, 'a');
    await instance.previous();
    assert.equal(audio.loads.at(-1).track.id, 'c');

    audio.finish();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(audio.loads.at(-1).track.id, 'a');

    await instance.playLibraryFrom(1);
    assert.deepEqual(queueIds(), ['a', 'b', 'c', 'd']);
    assert.equal(instance.getState().current, 1);
    await instance.next();
    assert.equal(audio.loads.at(-1).track.id, 'c');
  } finally {
    await instance.dispose();
  }
});

test('library and album playback replace the queue without duplicate entries', async () => {
  let audio;
  const instance = new PlayerService({
    createAudioEngine: () => {
      audio = fakeEngine();
      return audio;
    },
  });
  const queueIds = () => instance.getState().queue.map((entry) => entry.track.id);
  hydrate(instance, [track('a'), track('b'), track('c')]);
  try {
    await instance.playLibraryFrom(1);
    assert.deepEqual(queueIds(), ['a', 'b', 'c']);
    assert.equal(instance.getState().current, 1);
    assert.equal(audio.loads.at(-1).track.id, 'b');

    await instance.playLibraryFrom(1);
    assert.deepEqual(queueIds(), ['a', 'b', 'c'], 'repeated library play must not duplicate the queue');

    await instance.playAlbum([2, 0, 1], 1);
    assert.deepEqual(queueIds(), ['c', 'a', 'b']);
    assert.equal(instance.getState().current, 1);
    assert.equal(audio.loads.at(-1).track.id, 'a');

    await instance.queue.playIndex(2);
    assert.equal(instance.getState().current, 2);
    assert.deepEqual(queueIds(), ['c', 'a', 'b']);
    assert.equal(audio.loads.at(-1).track.id, 'b');

    await instance.queue.removeAt(1);
    assert.deepEqual(queueIds(), ['c', 'b']);
    assert.equal(instance.getState().current, 1);
    assert.equal(instance.getState().status, 'playing');

    await instance.queue.moveByIndex(0, 1);
    assert.deepEqual(queueIds(), ['b', 'c']);
    assert.equal(instance.getState().current, 0);

    await instance.queue.clear();
    assert.deepEqual(queueIds(), []);
    assert.equal(instance.getState().current, -1);
    assert.deepEqual(instance.getState().tracks.map((item) => item.id), ['a', 'b', 'c']);
  } finally {
    await instance.dispose();
  }
});

test('player facade returns public snapshots without exposing the audio engine', async () => {
  const service = new PlayerService({
    createId: (() => {
      let value = 0;
      return () => `facade-${++value}`;
    })(),
    createAudioEngine: () => fakeEngine(),
  });
  hydrate(service, [track('one')]);
  const { api } = createPlayerApi(service);

  const snapshot = await api.getSnapshot();
  assert.equal(api.version, 1);
  assert.equal(snapshot.currentTrack.id, 'one');
  assert.equal(snapshot.currentTrack.artwork, undefined);
  assert.equal('engine' in snapshot, false);
  assert.equal('url' in snapshot.currentTrack, false);
  assert.deepEqual((await api.queue.get()).items.map((item) => item.id), ['one']);
  assert.deepEqual(await api.getCapabilities(), {
    read: true,
    control: true,
    queueWrite: true,
    clock: true,
  });
  await service.dispose();
});
