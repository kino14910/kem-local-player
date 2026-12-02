import assert from 'node:assert/strict';
import { test } from 'node:test';
import { get } from 'svelte/store';
import { id3Frame, syltFrame, synchsafe } from './sylt-fixture.mjs';
import { PlayerService } from '../src/client/core/player-service.ts';
import { createPlayerStore } from '../src/client/state/player-store.ts';

const encode = new TextEncoder();
const frontPng = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
const backPng = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 2]);

function textFrame(id, text) {
  return id3Frame(id, Uint8Array.of(3), encode.encode(text));
}

function pictureFrame(type, data) {
  return id3Frame('APIC', Uint8Array.of(0), encode.encode('image/png\0'), Uint8Array.of(type, 0), data);
}

function chunk(id, data) {
  const result = Buffer.alloc(8 + data.length + (data.length % 2));
  result.write(id, 0, 4, 'ascii');
  result.writeUInt32LE(data.length, 4);
  data.copy(result, 8);
  return result;
}

function wavFile(path, { title, artist, album, seconds = 1, pictures = [], sylt = [] }) {
  const sampleRate = 8000;
  const format = Buffer.alloc(16);
  format.writeUInt16LE(1, 0);
  format.writeUInt16LE(1, 2);
  format.writeUInt32LE(sampleRate, 4);
  format.writeUInt32LE(sampleRate, 8);
  format.writeUInt16LE(1, 12);
  format.writeUInt16LE(8, 14);
  const info = Buffer.concat([
    Buffer.from('INFO', 'ascii'),
    chunk('INAM', Buffer.from(`${title}\0`, 'utf8')),
    chunk('IART', Buffer.from(`${artist}\0`, 'utf8')),
  ]);
  const frames = [
    textFrame('TIT2', title),
    textFrame('TPE1', artist),
    ...(album ? [textFrame('TALB', album)] : []),
    ...pictures,
    ...(sylt.length ? [syltFrame(sylt)] : []),
  ];
  const tag = Buffer.concat([
    Buffer.from('ID3', 'ascii'),
    Buffer.from([4, 0, 0]),
    Buffer.from(synchsafe(frames.reduce((size, frame) => size + frame.length, 0))),
    ...frames,
  ]);
  const body = Buffer.concat([
    Buffer.from('WAVE', 'ascii'),
    chunk('fmt ', format),
    chunk('LIST', info),
    chunk('id3 ', tag),
    chunk('data', Buffer.alloc(sampleRate * seconds)),
  ]);
  const header = Buffer.alloc(8);
  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(body.length, 4);
  const value = new File([Buffer.concat([header, body])], path.slice(path.lastIndexOf('/') + 1), {
    type: 'audio/wav',
  });
  Object.defineProperty(value, 'webkitRelativePath', { value: path });
  return value;
}

class FakeParam {
  value = 0;
  calls = [];
  cancelScheduledValues() {}
  cancelAndHoldAtTime() {}
  setValueAtTime(value) {
    this.value = value;
    this.calls.push(['set', value]);
  }
  linearRampToValueAtTime(value) {
    this.value = value;
    this.calls.push(['ramp', value]);
  }
  setTargetAtTime(value) {
    this.value = value;
  }
}

class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  type = 'peaking';
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  connect() {}
  disconnect() {}
}

function installAudio(t) {
  const service = new PlayerService();
  const player = createPlayerStore(service);
  const listeners = new Map();
  const audio = {
    volume: 1,
    muted: false,
    duration: 0,
    currentTime: 0,
    paused: true,
    src: '',
    readyState: 1,
    seekable: { length: 1 },
    error: null,
    addEventListener(type, listener) {
      const entries = listeners.get(type) ?? [];
      entries.push(listener);
      listeners.set(type, entries);
    },
    removeEventListener(type, listener) {
      listeners.set(type, (listeners.get(type) ?? []).filter((entry) => entry !== listener));
    },
    emit(type) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener();
    },
    async play() {
      this.paused = false;
      this.emit('play');
      this.emit('playing');
    },
    pause() {
      if (this.paused) return;
      this.paused = true;
      this.emit('pause');
    },
    removeAttribute(name) {
      if (name === 'src') this.src = '';
    },
    load() {},
  };
  const contexts = [];
  class FakeAudioContext {
    state = 'running';
    currentTime = 0;
    destination = new FakeNode();
    gains = [];
    constructor() {
      contexts.push(this);
    }
    createGain() {
      const node = new FakeNode();
      this.gains.push(node);
      return node;
    }
    createBiquadFilter() {
      return new FakeNode();
    }
    createAnalyser() {
      return new FakeNode();
    }
    createMediaElementSource() {
      return new FakeNode();
    }
    async resume() {
      this.state = 'running';
    }
    async close() {
      this.state = 'closed';
    }
  }
  const originalAudioContext = globalThis.AudioContext;
  const originalDocument = globalThis.document;
  globalThis.AudioContext = FakeAudioContext;
  globalThis.document = { createElement: () => audio };
  t.after(async () => {
    await service.dispose();
    if (originalAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalAudioContext;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });
  return { audio, contexts, service, player };
}

function hydrate(service, tracks, current = 0, patch = {}) {
  service.setState({
    tracks,
    current,
    playing: false,
    status: 'paused',
    duration: tracks[current]?.duration ?? 0,
    position: 0,
    volume: 0.8,
    muted: false,
    lastVolume: 0.8,
    fadeEnabled: true,
    queueRevision: 0,
    revision: 0,
    error: null,
    ...patch,
  });
}

function track(id, duration = 120) {
  return {
    id,
    name: `${id}.mp3`,
    title: id,
    artist: 'artist',
    album: '',
    duration,
    url: `blob:${id}`,
    lyrics: [],
  };
}

test('folder import filters files, sorts by relative path and discovers sidecars', async (t) => {
  const { player, service } = installAudio(t);
  const revoked = [];
  const created = [];
  let coverCount = 0;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = (file) => {
    if (typeof file.webkitRelativePath === 'string') return `blob:${file.webkitRelativePath}`;
    created.push(file);
    return `blob:cover:${++coverCount}`;
  };
  URL.revokeObjectURL = (url) => revoked.push(url);
  const file = (path, content = '') => {
    const value = new File([content], path.slice(path.lastIndexOf('/') + 1));
    Object.defineProperty(value, 'webkitRelativePath', { value: path });
    return value;
  };
  try {
    // Import autoplay is opt-in now; this test covers the enabled path.
    service.setAutoPlayOnImport(true);
    await service.selectFolder([
      file('Music/B/01.flac'),
      file('Music/A/02.LRC', '[00:00.10]不应读取的歌词'),
      file('Music/A/01.lrc', '[00:02.00]其他目录歌词'),
      wavFile('Music/A/02.WAV', {
        title: 'Metadata Title',
        artist: 'Metadata Artist',
        album: 'Metadata Album',
        pictures: [pictureFrame(4, backPng), pictureFrame(3, frontPng)],
        sylt: [['第二行', 2500], ['第一行', 1000]],
      }),
      file('Music/A/03.opus'),
      file('Music/notes.txt'),
    ]);

    const state = get(player);
    assert.deepEqual(state.tracks.map((track) => track.name), ['02.WAV', '03.opus', '01.flac']);
    assert.equal(state.tracks[0].title, 'Metadata Title');
    assert.equal(state.tracks[0].artist, 'Metadata Artist');
    assert.equal(state.tracks[0].album, 'Metadata Album');
    assert.equal(state.tracks[0].cover, 'blob:cover:1');
    assert.equal(state.tracks[0].duration, 1);
    assert.equal(created.length, 1);
    assert.equal(created[0].type, 'image/png');
    assert.deepEqual(Buffer.from(await created[0].arrayBuffer()), Buffer.from(frontPng));
    assert.equal(state.tracks[1].title, '03');
    assert.equal(state.tracks[1].artist, '未知歌手');
    assert.equal(state.tracks[1].album, '');
    assert.equal(state.tracks[1].cover, undefined);
    assert.equal(state.tracks[1].duration, 0);
    assert.equal('lyrics' in state.tracks[0], false, 'the player no longer parses lyrics');
    // `A/01.lrc` must not attach to `B/01.flac` despite the identical base name.
    assert.equal(state.tracks[0].sidecar?.name, '02.LRC');
    assert.equal(state.tracks[2].sidecar, undefined);
    assert.equal(state.tracks[1].sidecar, undefined);
    assert.equal(state.current, 0);
    assert.equal(state.playing, true);
    await service.seek(1);
    assert.equal(new Set(state.tracks.map((track) => track.id)).size, state.tracks.length);
    assert.ok(state.tracks.every((track) => typeof track.id === 'string' && track.id.length > 0));
    await service.dispose();
  } finally {
    if (originalCreate === undefined) delete URL.createObjectURL;
    else URL.createObjectURL = originalCreate;
    if (originalRevoke === undefined) delete URL.revokeObjectURL;
    else URL.revokeObjectURL = originalRevoke;
  }
  assert.deepEqual(revoked, [
    'blob:Music/A/02.WAV',
    'blob:cover:1',
    'blob:Music/A/03.opus',
    'blob:Music/B/01.flac',
  ]);
});

test('a rescan keeps the track identity and picks up a new sidecar', async (t) => {
  const { player, service } = installAudio(t);
  const relative = (path, content = '') => {
    const value = new File([content], path.slice(path.lastIndexOf('/') + 1));
    Object.defineProperty(value, 'webkitRelativePath', { value: path });
    return value;
  };
  // The same File instance keeps size/mtime, so the rescan reuses the track.
  const audio = wavFile('Music/A/01.WAV', { title: 'One', artist: 'A' });

  await service.selectFolder([audio]);
  const before = get(player).tracks[0];
  assert.equal(before.sidecar, undefined);

  await service.selectFolder([audio, relative('Music/A/01.lrc', '[00:01.00]sidecar')]);
  const after = get(player).tracks[0];
  assert.equal(after.id, before.id, 'the audio file keeps its identity and source handle');
  assert.equal(after.sidecar?.name, '01.lrc');
  assert.equal('lyrics' in after, false, 'the sidecar is discovered, never parsed by the player');
});

test('metadata duration drives the progress range and seek bounds', async (t) => {
  const { audio, player, service } = installAudio(t);
  hydrate(service, [track('one')]);
  await service.playAt(0);
  assert.equal(get(player).duration, 120);

  await service.seek(180);
  assert.equal(audio.currentTime, 120);
  await service.seek(-1);
  assert.equal(audio.currentTime, 0);

  hydrate(service, [track('one', 0)]);
  audio.duration = 999;
  audio.emit('loadedmetadata');
  assert.equal(get(player).duration, 999);
});

test('rejected playback keeps the imported track selected without rejecting', async (t) => {
  const { audio, player, service } = installAudio(t);
  audio.play = async () => {
    throw new DOMException('Autoplay blocked', 'NotAllowedError');
  };
  hydrate(service, [track('one')], -1);

  await assert.doesNotReject(service.playAt(0));
  const state = get(player);
  assert.equal(state.tracks.length, 1);
  assert.equal(state.current, 0);
  assert.equal(state.playing, false);
  assert.equal(state.status, 'error');
  assert.equal(state.duration, 120);
  assert.equal(state.position, 0);
  assert.equal(state.error.code, 'autoplay-blocked');
});

test('a new Host boot drops media created before the restart', async (t) => {
  const { player, service } = installAudio(t);
  const revoked = [];
  const original = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => revoked.push(url);
  try {
    await service.observeHostBoot('boot-a');
    hydrate(service, [
      { ...track('one'), cover: 'blob:cover-one' },
      track('two'),
    ], 1, { playing: true, status: 'playing', position: 12, volume: 0.4 });

    await service.observeHostBoot('boot-a');
    assert.equal(get(player).tracks.length, 2);
    assert.deepEqual(revoked, []);

    await service.observeHostBoot('boot-b');
    const state = get(player);
    assert.deepEqual(state.tracks, []);
    assert.equal(state.current, -1);
    assert.equal(state.playing, false);
    assert.equal(state.status, 'idle');
    assert.equal(state.duration, 0);
    assert.equal(state.position, 0);
    assert.equal(state.volume, 0.4);
    assert.equal(state.fadeEnabled, true);
    assert.deepEqual(revoked, ['blob:one', 'blob:cover-one', 'blob:two']);
  } finally {
    if (original === undefined) delete URL.revokeObjectURL;
    else URL.revokeObjectURL = original;
  }
});

test('fade delays track changes and pause until the engine fade completes', async (t) => {
  const { audio, contexts, player, service } = installAudio(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  hydrate(service, [track('one'), track('two')], 0, { playing: true, status: 'playing', position: 10 });
  await service.playAt(0);
  const trackGain = contexts[0].gains[0].gain;

  const switching = service.next();
  await Promise.resolve();
  assert.equal(audio.src, 'blob:one');
  t.mock.timers.tick(500);
  await switching;
  assert.equal(audio.src, 'blob:two');
  assert.ok(trackGain.calls.some(([kind, value]) => kind === 'ramp' && value === 1));

  const pausing = service.toggle();
  await Promise.resolve();
  assert.equal(audio.paused, false);
  t.mock.timers.tick(500);
  await pausing;
  assert.equal(audio.paused, true);

  await service.toggle();
  assert.equal(get(player).playing, true);
  assert.equal(audio.paused, false);
});

test('disabling fade switches tracks and pauses immediately', async (t) => {
  const { audio, contexts, player, service } = installAudio(t);
  hydrate(service, [track('one'), track('two')], 0, { playing: true, status: 'playing', position: 10 });
  await service.playAt(0);
  service.setFadeEnabled(false);
  await service.next();
  assert.equal(audio.src, 'blob:two');
  await service.toggle();
  assert.equal(audio.paused, true);
  assert.equal(get(player).playing, false);
  service.setVolume(0.3);
  assert.equal(contexts[0].gains[1].gain.value, 0.3);
});
