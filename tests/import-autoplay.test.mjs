import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlayerService } from '../src/client/core/player-service.ts';
import {
  autoPlayOnImportSettingKey,
  readAutoPlayOnImport,
} from '../src/client/utils/settings.ts';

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
      };
      emit();
    },
    async play() {
      snapshot = { ...snapshot, phase: 'playing' };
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
      };
      emit();
    },
    async seek(seconds) {
      snapshot = { ...snapshot, phase: 'paused', position: seconds };
      emit();
    },
    setVolume(volume) {
      snapshot = { ...snapshot, volume };
      emit();
    },
    setFadeEnabled() {},
    setEqualizer() {},
    getAnalyserNode: () => null,
    async dispose() {
      snapshot = { ...snapshot, phase: 'closed', contextState: 'closed' };
      emit();
      listeners.clear();
    },
  };
}

function createService() {
  let now = 0;
  let engine;
  const service = new PlayerService({
    now: () => now,
    createId: (() => {
      let value = 0;
      return () => `import-${++value}`;
    })(),
    createAudioEngine: () => {
      engine = fakeEngine();
      return engine;
    },
  });
  return {
    service,
    engine: () => engine,
    advance(seconds) {
      now += seconds * 1000;
    },
  };
}

/** Builds the FileList shape a directory pick produces, including relative paths. */
function folder(root, names) {
  return names.map((name) => {
    const file = new File([new Uint8Array([0x49, 0x44, 0x33, 0x04])], name, {
      type: 'audio/mpeg',
    });
    Object.defineProperty(file, 'webkitRelativePath', { value: `${root}/${name}` });
    return file;
  });
}

const snapshotOf = (settings) => ({
  bootId: 'boot-a',
  revision: 1,
  plugins: [{ id: 'local-player', settings }],
});

test('autoplay defaults to off and unreadable settings fall back to off', async () => {
  const { service } = createService();
  const key = autoPlayOnImportSettingKey;
  try {
    assert.equal(service.getState().autoPlayOnImport, false);
    assert.equal(readAutoPlayOnImport(null), false);
    assert.equal(readAutoPlayOnImport(snapshotOf(undefined)), false);
    assert.equal(readAutoPlayOnImport(snapshotOf({})), false);
    assert.equal(readAutoPlayOnImport(snapshotOf({ [key]: true })), true);
    assert.equal(readAutoPlayOnImport(snapshotOf({ [key]: false })), false);
    assert.equal(readAutoPlayOnImport(snapshotOf({ [key]: 'true' })), false);
    assert.equal(readAutoPlayOnImport(snapshotOf({ [key]: 1 })), false);
    assert.equal(
      readAutoPlayOnImport({
        bootId: 'boot-a',
        revision: 1,
        plugins: [{ id: 'other-plugin', settings: { [key]: true } }],
      }),
      false,
    );
    // A malformed snapshot must degrade instead of throwing during a render.
    assert.equal(readAutoPlayOnImport({ bootId: 'boot-a', revision: 1 }), false);
    assert.equal(readAutoPlayOnImport({ plugins: { find: null } }), false);
    assert.equal(readAutoPlayOnImport({ plugins: 'broken' }), false);
  } finally {
    await service.dispose();
  }
});

test('importing a folder only fills the library while autoplay is off', async () => {
  const { service, engine } = createService();
  try {
    await service.selectFolder(folder('album-a', ['02.mp3', '01.mp3']));
    const state = service.getState();
    assert.deepEqual(state.tracks.map((track) => track.name), ['01.mp3', '02.mp3']);
    assert.equal(state.current, -1, 'import leaves no current track when playback is off');
    assert.equal(state.playing, false);
    assert.equal(state.status, 'idle');
    assert.equal(state.position, 0);
    assert.equal(engine(), undefined, 'no audio engine should be created without playback');
  } finally {
    await service.dispose();
  }
});

test('importing a folder starts playback once the scan committed when autoplay is on', async () => {
  const { service, engine } = createService();
  try {
    service.setAutoPlayOnImport(true);
    await service.selectFolder(folder('album-a', ['02.mp3', '01.mp3']));
    const state = service.getState();
    assert.equal(state.status, 'playing');
    assert.equal(state.playing, true);
    assert.equal(state.tracks.length, 2);
    const loads = engine().loads;
    assert.equal(loads.length, 1);
    assert.equal(loads[0].track.id, state.tracks[state.current].id);
    assert.equal(loads[0].options.autoplay, true);
  } finally {
    await service.dispose();
  }
});

test('repeated import events and parked playback never restart a track', async () => {
  const { service, engine, advance } = createService();
  try {
    service.setAutoPlayOnImport(true);
    const files = folder('album-a', ['01.mp3', '02.mp3']);
    await service.selectFolder(files);
    assert.equal(engine().loads.length, 1);

    // A replayed import event while the autoplay start runs must not stack.
    await service.selectFolder(files);
    assert.equal(engine().loads.length, 1);

    await service.playAt(1);
    await service.pause();
    // The engine reports the real paused position; mirror it without a seekable file.
    service.setState({ ...service.getState(), position: 42, duration: 120 });
    const paused = service.getState();
    assert.equal(paused.status, 'paused');
    advance(3);
    const loadsBefore = engine().loads.length;

    // Importing while paused must not replay the paused track or resume audio.
    await service.selectFolder(folder('album-b', ['03.mp3']));
    const afterPause = service.getState();
    assert.equal(afterPause.status, 'paused');
    assert.equal(afterPause.playing, false);
    assert.equal(afterPause.current, paused.current);
    assert.equal(afterPause.tracks[afterPause.current].id, paused.tracks[paused.current].id);
    assert.equal(service.getClock().positionSeconds, 42);
    assert.equal(engine().loads.length, loadsBefore);

    // A stopped player is just as much the user's own state.
    await service.stop();
    await service.selectFolder(folder('album-c', ['04.mp3']));
    assert.equal(service.getState().status, 'stopped');
    assert.equal(service.getState().playing, false);
    assert.equal(engine().loads.length, loadsBefore);
  } finally {
    await service.dispose();
  }
});

test('autoplay starts the newly imported batch, not a previously selected track', async () => {
  const { service, engine } = createService();
  try {
    await service.selectFolder(folder('album-a', ['01.mp3', '02.mp3']));
    assert.equal(engine(), undefined, 'autoplay is off by default');

    service.setAutoPlayOnImport(true);
    await service.selectFolder(folder('album-b', ['03.mp3']));
    const state = service.getState();
    assert.equal(state.status, 'playing');
    assert.equal(state.current, 2);
    assert.equal(state.tracks[state.current].name, '03.mp3');
    assert.equal(engine().loads.length, 1);
    assert.equal(engine().loads[0].track.id, state.tracks[2].id);
  } finally {
    await service.dispose();
  }
});

test('importing while a track plays keeps the current track, clock and queue intact', async () => {
  const { service, engine, advance } = createService();
  try {
    await service.selectFolder(folder('album-a', ['01.mp3', '02.mp3']));
    await service.playAt(1);
    advance(3);
    const before = service.getState();
    assert.equal(before.playing, true);
    const loadsBefore = engine().loads.length;

    await service.selectFolder(folder('album-b', ['03.mp3']));
    const after = service.getState();
    assert.equal(after.current, before.current);
    assert.equal(after.tracks[after.current].id, before.tracks[before.current].id);
    assert.equal(after.playing, true);
    assert.equal(service.getClock().positionSeconds, 3);
    assert.equal(engine().loads.length, loadsBefore, 'default settings must not reload the track');
    assert.deepEqual(after.tracks.map((track) => track.name), ['01.mp3', '02.mp3', '03.mp3']);

    // Even with autoplay enabled, an active playback is never restarted.
    service.setAutoPlayOnImport(true);
    await service.selectFolder(folder('album-c', ['04.mp3']));
    assert.equal(service.getState().current, before.current);
    assert.equal(service.getState().playing, true);
    assert.equal(engine().loads.length, loadsBefore);
  } finally {
    await service.dispose();
  }
});

test('concurrent folder imports keep both directories and start playback at most once', async () => {
  const { service, engine } = createService();
  try {
    service.setAutoPlayOnImport(true);
    await Promise.all([
      service.selectFolder(folder('album-a', ['01.mp3'])),
      service.selectFolder(folder('album-b', ['02.mp3'])),
    ]);
    const state = service.getState();
    assert.deepEqual(
      [...state.tracks.map((track) => track.name)].sort(),
      ['01.mp3', '02.mp3'],
    );
    assert.equal(state.musicDirectories.length, 2, 'both picked directories are registered');
    assert.equal(engine().loads.length, 1, 'the second import must not stack a second start');
    assert.equal(state.playing, true);
    assert.equal(
      engine().loads[0].track.id,
      state.tracks[state.current].id,
      'playback starts on the track that is loaded',
    );
  } finally {
    await service.dispose();
  }
});

test('the host setting reaches the shared player store and only commits on change', async () => {
  const { get } = await import('svelte/store');
  const { createPlayerStore } = await import('../src/client/state/player-store.ts');
  const service = new PlayerService();
  const player = createPlayerStore(service);
  const key = autoPlayOnImportSettingKey;
  try {
    assert.equal(get(player).autoPlayOnImport, false);
    service.setAutoPlayOnImport(readAutoPlayOnImport(snapshotOf({ [key]: true })));
    assert.equal(get(player).autoPlayOnImport, true);
    const revision = get(player).revision;
    service.setAutoPlayOnImport(true);
    assert.equal(get(player).revision, revision, 'unchanged settings must not churn state');
    service.setAutoPlayOnImport(readAutoPlayOnImport(snapshotOf({ [key]: false })));
    assert.equal(get(player).autoPlayOnImport, false);
    service.setAutoPlayOnImport(readAutoPlayOnImport(null));
    assert.equal(get(player).autoPlayOnImport, false);
  } finally {
    await service.dispose();
  }
});
