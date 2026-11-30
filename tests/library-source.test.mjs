import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createService, hydrate, makeTrack } from './player-fixture.mjs';
import { createPlayerApi } from '../src/services/player-api.ts';
import { createLibrarySourceApi, MAX_READ_BYTES } from '../src/services/library-source-api.ts';

const AUDIO = 'audio-bytes-0123456789';
const LRC = '[00:01.00]sidecar line';

function setup(tracks) {
  const harness = createService();
  hydrate(harness.service, tracks ?? [
    makeTrack('one', {
      file: new File([AUDIO], 'one.mp3'),
      sidecar: { file: new File([LRC], 'one.lrc'), name: 'one.lrc' },
    }),
    makeTrack('two', { file: new File(['other'], 'two.mp3') }),
  ]);
  const player = createPlayerApi(harness.service);
  const sources = createLibrarySourceApi({
    resolve: (trackId, kind) => harness.service.resolveSourceBlob(trackId, kind),
  });
  return { ...harness, player, sources };
}

const decode = (bytes) => new TextDecoder().decode(bytes);

test('reads the authorized audio source in chunks', async () => {
  const { player, sources, service } = setup();
  const { audio } = await player.api.getTrackSources({ trackId: 'one' });
  assert.deepEqual(audio, { id: 'audio:one', kind: 'audio' });

  const reader = await sources.api.open(audio);
  try {
    assert.equal(await reader.size(), AUDIO.length);
    assert.equal(decode(await reader.read(0, 5)), 'audio');
    assert.equal(decode(await reader.read(5, 5)), '-byte');
    assert.equal(decode(await reader.read(0, AUDIO.length * 2)), AUDIO, 'reads clamp at EOF');
    assert.equal((await reader.read(AUDIO.length, 10)).length, 0);
    assert.equal((await reader.read(0, 0)).length, 0);
  } finally {
    reader.close();
  }

  sources.dispose();
  player.dispose();
  await service.dispose();
});

test('reads the same-directory lyric sidecar', async () => {
  const { player, sources, service } = setup();
  const { lyricsSidecar } = await player.api.getTrackSources({ trackId: 'one' });
  assert.deepEqual(lyricsSidecar, { id: 'lyrics-sidecar:one', kind: 'lyrics-sidecar' });

  const reader = await sources.api.open(lyricsSidecar);
  assert.equal(decode(await reader.read(0, 64)), LRC);
  reader.close();

  const noSidecar = await player.api.getTrackSources({ trackId: 'two' });
  assert.equal(noSidecar.lyricsSidecar, null);

  sources.dispose();
  player.dispose();
  await service.dispose();
});

test('rejects unknown, malformed and forged handles before any lookup', async () => {
  const { sources, service } = setup();
  const rejected = async (handle, code) => {
    await assert.rejects(sources.api.open(handle), (error) => {
      assert.equal(error.code, code, `${JSON.stringify(handle)} -> ${error.code}`);
      return true;
    });
  };

  await rejected({ id: 'audio:ghost', kind: 'audio' }, 'NOT_FOUND');
  await rejected({ id: 'audio:../one', kind: 'audio' }, 'INVALID_ARGUMENT');
  await rejected({ id: 'audio:one/../../x', kind: 'audio' }, 'INVALID_ARGUMENT');
  await rejected({ id: 'audio:/etc/passwd', kind: 'audio' }, 'INVALID_ARGUMENT');
  await rejected({ id: 'audio:C:\\music\\one.mp3', kind: 'audio' }, 'INVALID_ARGUMENT');
  await rejected({ id: 'one.lrc', kind: 'lyrics-sidecar' }, 'INVALID_ARGUMENT');
  await rejected({ id: 'lyrics-sidecar:one', kind: 'audio' }, 'INVALID_ARGUMENT');
  await rejected({ id: 'video:one', kind: 'audio' }, 'INVALID_ARGUMENT');
  await rejected({ id: 42, kind: 'audio' }, 'INVALID_ARGUMENT');
  await rejected({ id: 'audio:one', kind: 'video' }, 'INVALID_ARGUMENT');
  await rejected(null, 'INVALID_ARGUMENT');

  sources.dispose();
  await service.dispose();
});

test('validates read bounds and refuses oversized reads', async () => {
  const { player, sources, service } = setup();
  const { audio } = await player.api.getTrackSources({ trackId: 'one' });
  const reader = await sources.api.open(audio);

  await assert.rejects(reader.read(-1, 4), (error) => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(reader.read(0, -4), (error) => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(reader.read(Number.NaN, 4), (error) => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(reader.read(0, Number.POSITIVE_INFINITY), (error) => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(reader.read(0, MAX_READ_BYTES + 1), (error) => error.code === 'RESOURCE_EXHAUSTED');

  reader.close();
  sources.dispose();
  player.dispose();
  await service.dispose();
});

test('a closed reader stops serving bytes and closes idempotently', async () => {
  const { player, sources, service } = setup();
  const { audio } = await player.api.getTrackSources({ trackId: 'one' });
  const reader = await sources.api.open(audio);
  reader.close();
  assert.doesNotThrow(() => reader.close());
  await assert.rejects(reader.size(), (error) => error.code === 'PLUGIN_INACTIVE');
  await assert.rejects(reader.read(0, 1), (error) => error.code === 'PLUGIN_INACTIVE');

  sources.dispose();
  player.dispose();
  await service.dispose();
});

test('removing a track revokes new opens but never corrupts an open reader', async () => {
  const { player, sources, service } = setup();
  const { audio } = await player.api.getTrackSources({ trackId: 'one' });
  const reader = await sources.api.open(audio);

  await player.api.queue.remove({ trackIds: ['one'] });
  await assert.rejects(sources.api.open(audio), (error) => error.code === 'NOT_FOUND');
  assert.equal(decode(await reader.read(0, 5)), 'audio', 'an open reader owns its snapshot');

  reader.close();
  sources.dispose();
  player.dispose();
  await service.dispose();
});

test('concurrent readers stay independent', async () => {
  const { player, sources, service } = setup();
  const { audio } = await player.api.getTrackSources({ trackId: 'one' });
  const { audio: other } = await player.api.getTrackSources({ trackId: 'two' });
  const first = await sources.api.open(audio);
  const second = await sources.api.open(other);

  const [left, right] = await Promise.all([first.read(0, 5), second.read(0, 5)]);
  assert.equal(decode(left), 'audio');
  assert.equal(decode(right), 'other');
  assert.equal(decode(await first.read(10, 4)), 's-01');
  assert.equal(decode(await second.read(0, 5)), 'other');

  first.close();
  assert.equal(decode(await second.read(0, 5)), 'other', 'closing one reader leaves the other usable');
  second.close();

  sources.dispose();
  player.dispose();
  await service.dispose();
});

test('service disposal closes every reader it handed out', async () => {
  const { player, sources, service } = setup();
  const { audio } = await player.api.getTrackSources({ trackId: 'one' });
  const reader = await sources.api.open(audio);

  sources.dispose();
  await assert.rejects(reader.read(0, 1), (error) => error.code === 'PLUGIN_INACTIVE');
  await assert.rejects(sources.api.open(audio), (error) => error.code === 'PLUGIN_INACTIVE');
  assert.doesNotThrow(() => sources.dispose());
  assert.doesNotThrow(() => reader.close());

  player.dispose();
  await service.dispose();
});

test('a consumer scope closes its reader with the plugin fiber', async () => {
  const { player, sources, service } = setup();
  const disposers = [];
  const scope = {
    effect(setup) {
      const dispose = setup();
      disposers.push(dispose);
      return dispose;
    },
  };
  const { audio } = await player.api.getTrackSources({ trackId: 'one' });
  const reader = await sources.api.open(audio, { scope });
  assert.equal((await reader.read(0, 5)).length, 5);

  disposers[0]();
  await assert.rejects(reader.read(0, 1), (error) => error.code === 'PLUGIN_INACTIVE');

  const brokenScope = {
    effect() {
      throw new Error('inactive fiber');
    },
  };
  await assert.rejects(sources.api.open(audio, { scope: brokenScope }), /inactive fiber/);

  sources.dispose();
  player.dispose();
  await service.dispose();
});
