import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlayerService } from '../src/client/core/player-service.ts';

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
    paused: 0,
    stopped: 0,
    getSnapshot: () => ({ ...snapshot }),
    subscribe(listener) {
      listeners.add(listener);
      listener({ ...snapshot });
      return () => listeners.delete(listener);
    },
    async unlock() {},
    async load(track, options = {}) {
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
      this.paused += 1;
      snapshot = { ...snapshot, phase: 'paused' };
      emit();
    },
    stop() {
      this.stopped += 1;
      snapshot = { ...snapshot, phase: 'idle', trackId: null };
      emit();
    },
    async seek(seconds) {
      snapshot = { ...snapshot, position: seconds };
      emit();
    },
    setVolume() {},
    setFadeEnabled() {},
    setEqualizer() {},
    getAnalyserNode: () => null,
    async dispose() {},
  };
}

function createService() {
  let sequence = 0;
  return new PlayerService({
    createAudioEngine: () => fakeEngine(),
    createId: () => `id-${++sequence}`,
  });
}

function audioFile(path, { content = 'audio', lastModified = 1_700_000_000_000 } = {}) {
  const file = new File([content], path.slice(path.lastIndexOf('/') + 1), {
    type: 'audio/mpeg',
    lastModified,
  });
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}

function anyFile(path, content = 'notes') {
  const file = new File([content], path.slice(path.lastIndexOf('/') + 1), {
    lastModified: 1_700_000_000_000,
  });
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}

/** Node has no blob URLs; keep the mapping so revocations can be asserted. */
function stubBlobUrls() {
  const revoked = [];
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = (value) =>
    value instanceof File ? `blob:${value.webkitRelativePath || value.name}` : 'blob:cover';
  URL.revokeObjectURL = (url) => revoked.push(url);
  return {
    revoked,
    restore() {
      if (originalCreate === undefined) delete URL.createObjectURL;
      else URL.createObjectURL = originalCreate;
      if (originalRevoke === undefined) delete URL.revokeObjectURL;
      else URL.revokeObjectURL = originalRevoke;
    },
  };
}

test('imports a directory once and reports its files', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();

  const results = await service.addMusicDirectory([
    audioFile('Music/A/02.mp3'),
    audioFile('Music/A/01.mp3'),
    audioFile('Music/B/03.flac'),
    anyFile('Music/cover.txt'),
  ]);

  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'added');
  assert.equal(results[0].name, 'Music');
  assert.equal(results[0].added, 3);

  const state = service.getState();
  assert.equal(state.musicDirectories.length, 1);
  const directory = state.musicDirectories[0];
  assert.equal(directory.status, 'ready');
  assert.equal(directory.trackCount, 3);
  assert.equal(directory.path, 'Music');
  assert.equal(directory.warningCount, 0);
  assert.equal(directory.progress, undefined);
  assert.deepEqual(
    state.tracks.map((track) => track.relativePath),
    ['A/01.mp3', 'A/02.mp3', 'B/03.flac'],
  );
  assert.ok(state.tracks.every((track) => track.directoryId === directory.id));
  assert.equal(state.current, -1, 'adding a directory must not start playback');
  assert.equal(state.playing, false);
});

test('rejects the same directory twice instead of duplicating tracks', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();
  const files = [audioFile('Music/01.mp3'), audioFile('Music/02.mp3')];

  await service.addMusicDirectory(files);
  const first = service.getState();
  const duplicate = await service.addMusicDirectory([
    audioFile('Music/01.mp3'),
    audioFile('Music/02.mp3'),
  ]);

  assert.equal(duplicate[0].status, 'duplicate');
  assert.match(duplicate[0].message, /已在音乐库中/);
  const state = service.getState();
  assert.equal(state.musicDirectories.length, 1);
  assert.equal(state.tracks.length, 2);
  assert.deepEqual(
    state.tracks.map((track) => track.id),
    first.tracks.map((track) => track.id),
  );
  assert.equal(blobs.revoked.length, 0);
});

test('refreshes a changed directory in place and keeps unchanged tracks', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();

  await service.addMusicDirectory([
    audioFile('Music/keep.mp3', { content: 'keep' }),
    audioFile('Music/drop.mp3', { content: 'drop' }),
  ]);
  const before = service.getState();
  const keptId = before.tracks.find((track) => track.relativePath === 'keep.mp3').id;
  const droppedUrl = before.tracks.find((track) => track.relativePath === 'drop.mp3').url;

  const result = await service.addMusicDirectory([
    audioFile('Music/keep.mp3', { content: 'keep' }),
    audioFile('Music/new.mp3', { content: 'new' }),
  ]);

  assert.equal(result[0].status, 'refreshed');
  assert.equal(result[0].added, 1);
  assert.equal(result[0].removed, 1);
  const state = service.getState();
  assert.equal(state.musicDirectories.length, 1, 'a refresh must not add a second directory');
  assert.equal(state.musicDirectories[0].trackCount, 2);
  assert.deepEqual(
    state.tracks.map((track) => track.relativePath),
    ['keep.mp3', 'new.mp3'],
  );
  assert.equal(state.tracks[0].id, keptId, 'unchanged files keep their track identity');
  assert.ok(blobs.revoked.includes(droppedUrl), 'tracks removed by a refresh release their media');
});

test('reports an empty selection without creating a directory', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();

  const results = await service.addMusicDirectory([]);

  assert.equal(results[0].status, 'empty');
  assert.match(results[0].message, /没有访问权限/);
  assert.deepEqual(service.getState().musicDirectories, []);
});

test('records a directory that contains no supported audio', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();

  const results = await service.addMusicDirectory([
    anyFile('Docs/readme.txt'),
    anyFile('Docs/cover.jpg', 'image'),
  ]);

  assert.equal(results[0].status, 'empty');
  assert.match(results[0].message, /没有受支持的音频文件/);
  const state = service.getState();
  assert.equal(state.musicDirectories.length, 1);
  assert.equal(state.musicDirectories[0].status, 'empty');
  assert.equal(state.musicDirectories[0].trackCount, 0);
  assert.deepEqual(state.tracks, []);
});

test('falls back to file names when a file carries no readable metadata', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();
  // music-metadata returns an empty document instead of throwing for garbage
  // content, so the track still imports with filename-based metadata.
  const broken = audioFile('Music/broken.mp3', { content: '\u0000\u0001not really audio' });

  const results = await service.addMusicDirectory([broken, audioFile('Music/ok.mp3')]);

  assert.equal(results[0].status, 'added');
  assert.equal(results[0].trackCount, 2);
  const state = service.getState();
  assert.equal(state.tracks.length, 2);
  assert.equal(state.musicDirectories[0].warningCount, 0);
  assert.equal(state.tracks[0].title, 'broken');
  assert.equal(state.tracks[0].artist, '未知歌手');
});

test('marks a directory as failed when the import cannot start', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();
  const originalCreate = URL.createObjectURL;
  let calls = 0;
  URL.createObjectURL = (value) => {
    calls += 1;
    if (calls === 1) throw new Error('NotReadableError: 文件不可读');
    return originalCreate(value);
  };

  const results = await service.addMusicDirectory([audioFile('Broken/01.mp3')]);

  assert.equal(results[0].status, 'error');
  assert.match(results[0].message, /无法读取「Broken」/);
  const state = service.getState();
  assert.deepEqual(state.tracks, []);
  assert.equal(state.musicDirectories[0].status, 'error');
  assert.match(state.musicDirectories[0].error, /NotReadableError/);
});

test('removes a directory from the library without deleting files from disk', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();
  const root = await mkdtemp(join(tmpdir(), 'kem-directory-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const keepPath = join(root, 'keep.mp3');
  const dropPath = join(root, 'drop.mp3');
  const payload = Buffer.from('original audio bytes');
  await writeFile(keepPath, payload);
  await writeFile(dropPath, payload);
  const hash = createHash('sha256').update(payload).digest('hex');
  const toFile = async (path, relativePath) => {
    const info = await stat(path);
    const file = new File([await readFile(path)], relativePath.slice(relativePath.lastIndexOf('/') + 1), {
      lastModified: Math.trunc(info.mtimeMs),
    });
    Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
    return file;
  };

  await service.addMusicDirectory([
    await toFile(keepPath, 'Library/keep.mp3'),
    await toFile(dropPath, 'Library/drop.mp3'),
  ]);
  await service.addMusicDirectory([await toFile(keepPath, 'Other/keep.mp3')]);
  const libraryId = service.getState().musicDirectories[0].id;
  assert.equal(service.getState().tracks.length, 3);

  await service.removeMusicDirectory(libraryId);

  const state = service.getState();
  assert.equal(state.musicDirectories.length, 1);
  assert.equal(state.musicDirectories[0].name, 'Other');
  assert.equal(state.tracks.length, 1);
  assert.equal(state.tracks[0].relativePath, 'keep.mp3');
  assert.equal(state.current, -1);
  assert.equal(state.status, 'idle');
  assert.equal(
    createHash('sha256').update(await readFile(dropPath)).digest('hex'),
    hash,
    'removing a directory must not modify the source file',
  );
  assert.equal(await readFile(keepPath, 'utf8'), payload.toString());
});

test('stops playback when the current track belongs to the removed directory', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const engine = fakeEngine();
  let sequence = 0;
  const service = new PlayerService({
    createAudioEngine: () => engine,
    createId: () => `id-${++sequence}`,
  });

  await service.addMusicDirectory([audioFile('Remove/01.mp3')]);
  await service.addMusicDirectory([audioFile('Stay/01.mp3'), audioFile('Stay/02.mp3')]);
  const removing = service.getState().musicDirectories[0].id;
  await service.playAt(0);
  assert.equal(service.getState().playing, true);

  await service.removeMusicDirectory(removing);

  const state = service.getState();
  assert.equal(state.tracks.length, 2);
  assert.equal(state.playing, false);
  assert.equal(state.status, 'stopped');
  assert.equal(state.current, 0);
  assert.equal(state.tracks[state.current].name, '01.mp3');
  assert.equal(state.tracks[state.current].relativePath, '01.mp3');
  assert.ok(state.tracks.every((track) => track.directoryId !== removing));
  assert.equal(engine.stopped, 1);
});

test('keeps playback untouched when another directory is removed', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();

  await service.addMusicDirectory([audioFile('One/01.mp3')]);
  await service.addMusicDirectory([audioFile('Two/01.mp3')]);
  const second = service.getState().musicDirectories[1].id;
  await service.playAt(0);
  const playingId = service.getState().tracks[0].id;

  await service.removeMusicDirectory(second);

  const state = service.getState();
  assert.equal(state.tracks.length, 1);
  assert.equal(state.tracks[state.current].id, playingId);
  assert.equal(state.playing, true);
});

test('legacy selectFolder follows the import autoplay setting', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();

  await service.selectFolder([audioFile('Music/01.mp3'), audioFile('Music/02.mp3')]);
  assert.equal(service.getState().playing, false, 'autoplay is off by default');
  assert.equal(service.getState().current, -1);

  service.setAutoPlayOnImport(true);
  await service.selectFolder([audioFile('Other/03.mp3')]);

  const state = service.getState();
  assert.equal(state.tracks.length, 3);
  assert.equal(state.tracks[state.current].name, '03.mp3');
  assert.equal(state.playing, true);
  assert.equal(state.musicDirectories.length, 2);
});

test('a host restart clears directories and invalidates in-flight imports', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();
  await service.addMusicDirectory([audioFile('Music/01.mp3')]);
  assert.equal(service.getState().musicDirectories.length, 1);

  await service.observeHostBoot('boot-a');
  assert.equal(service.getState().musicDirectories.length, 1, 'first boot is the baseline');

  await service.observeHostBoot('boot-b');
  const state = service.getState();
  assert.deepEqual(state.musicDirectories, []);
  assert.deepEqual(state.tracks, []);
  assert.equal(state.current, -1);
});

test('ignores files without a relative path when a directory was picked', async () => {
  const blobs = stubBlobUrls();
  const service = createService();
  const loose = new File(['x'], 'loose.mp3', { type: 'audio/mpeg' });
  const real = audioFile('Music/01.mp3');
  try {
    const results = await service.addMusicDirectory([loose, real]);
    assert.equal(results[0].name, 'Music');
    assert.equal(service.getState().tracks.length, 1);
  } finally {
    blobs.restore();
  }
});

test('a host restart cancels an in-flight import without leaving a directory behind', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();
  await service.observeHostBoot('boot-a');

  const importing = service.addMusicDirectory([audioFile('Late/01.mp3')]);
  await service.observeHostBoot('boot-b');
  const results = await importing;

  assert.equal(results[0].status, 'cancelled');
  const state = service.getState();
  assert.deepEqual(state.musicDirectories, []);
  assert.deepEqual(state.tracks, []);
  assert.ok(blobs.revoked.includes('blob:Late/01.mp3'));
});


test('removing an importing directory disposes unfinished media and prevents late writes', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const service = createService();
  const importing = service.addMusicDirectory([audioFile('Late/01.mp3')]);
  await service.removeMusicDirectory(service.getState().musicDirectories[0].id);
  assert.equal((await importing)[0].status, 'cancelled');
  assert.deepEqual(service.getState().musicDirectories, []);
  assert.deepEqual(service.getState().tracks, []);
  assert.ok(blobs.revoked.includes('blob:Late/01.mp3'));
});
