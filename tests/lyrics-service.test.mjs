import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createService, hydrate, makeTrack } from './player-fixture.mjs';
import { createPlayerApi } from '../src/client/services/player-api.ts';
import { createLyricsService } from '../src/client/services/lyrics-service.ts';
import { ServiceError } from '../src/client/services/errors.ts';

function lrc(text, at = 0) {
  return { version: 1, timed: true, offsetSeconds: 0, lines: [{ at, text }] };
}

function setup({ tracks, timeoutMs, cacheSize, onProviderError } = {}) {
  const harness = createService();
  const sidecar = { file: new File(['[00:01.00]sidecar'], 'one.lrc'), name: 'one.lrc' };
  hydrate(harness.service, tracks ?? [
    makeTrack('one', { sidecar }),
    makeTrack('two', { sidecar: { ...sidecar, file: new File(['[00:02.00]two'], 'two.lrc') } }),
  ]);
  const player = createPlayerApi(harness.service);
  const failures = [];
  const lyrics = createLyricsService({
    player: player.api,
    timeoutMs,
    cacheSize,
    onProviderError: (failure) => {
      failures.push(failure);
      onProviderError?.(failure);
    },
  });
  return { ...harness, player, lyrics, failures };
}

function provider(id, priority, get, extra = {}) {
  return { id, priority, get, ...extra };
}

test('a registered provider answers with a stamped, frozen document', async () => {
  const { lyrics, player, service } = setup();
  const calls = [];
  lyrics.api.register(
    provider('test.basic', 5, async (input) => {
      calls.push(input);
      return lrc('hello');
    }),
  );

  const document = await lyrics.api.getForTrack({ trackId: 'one' });
  assert.equal(document.sourceId, 'test.basic');
  assert.equal(document.timed, true);
  assert.deepEqual(document.lines, [{ at: 0, text: 'hello' }]);
  assert.equal(Object.isFrozen(document), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].track.id, 'one');
  assert.deepEqual(calls[0].source, { id: 'audio:one', kind: 'audio' });
  assert.deepEqual(calls[0].lyricsSource, { id: 'lyrics-sidecar:one', kind: 'lyrics-sidecar' });

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('priority wins over registration order', async () => {
  const { lyrics, player, service } = setup();
  const order = [];
  lyrics.api.register(provider('low', 1, async () => (order.push('low'), null)));
  lyrics.api.register(provider('high', 10, async () => (order.push('high'), lrc('high'))));
  lyrics.api.register(provider('mid', 5, async () => (order.push('mid'), lrc('mid'))));

  assert.equal((await lyrics.api.getForTrack({ trackId: 'two' })).lines[0].text, 'high');
  assert.deepEqual(order, ['high']);

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('equal priorities keep registration order', async () => {
  const { lyrics, player, service } = setup();
  const seen = [];
  lyrics.api.register(provider('a', 5, async () => (seen.push('a'), null)));
  lyrics.api.register(provider('b', 5, async () => (seen.push('b'), lrc('b'))));
  lyrics.api.register(provider('c', 5, async () => (seen.push('c'), lrc('c'))));

  assert.equal((await lyrics.api.getForTrack({ trackId: 'one' })).lines[0].text, 'b');
  assert.deepEqual(seen, ['a', 'b']);

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('null, thrown errors, invalid documents and timeouts fall through', async () => {
  const { lyrics, player, service, failures } = setup();
  lyrics.api.register(provider('nullish', 40, async () => null));
  lyrics.api.register(provider('broken', 30, async () => {
    throw new Error('provider bug');
  }));
  lyrics.api.register(provider('invalid', 20, async () => ({ version: 1, timed: true, offsetSeconds: 0, lines: [{ at: Number.NaN, text: 'x' }] })));
  lyrics.api.register(provider('slow', 10, () => new Promise(() => {}), { timeoutMs: 10 }));
  lyrics.api.register(provider('good', 0, async () => lrc('fallback')));

  const document = await lyrics.api.getForTrack({ trackId: 'one' });
  assert.equal(document.lines[0].text, 'fallback');
  assert.equal(document.sourceId, 'good');
  assert.equal(failures.length, 3);
  assert.deepEqual(failures.map((failure) => failure.providerId), ['broken', 'invalid', 'slow']);
  assert.equal(failures[2].error.code, 'DEPENDENCY_UNAVAILABLE');

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('no provider answer returns null and null is never cached', async () => {
  const { lyrics, player, service } = setup({ cacheSize: 8 });
  let calls = 0;
  const disposeProvider = lyrics.api.register(provider('late', 1, async () => {
    calls += 1;
    return null;
  }));

  assert.equal(await lyrics.api.getForTrack({ trackId: 'one' }), null);
  assert.equal(await lyrics.api.getForTrack({ trackId: 'one' }), null);
  assert.equal(calls, 2, 'negative results must be retried');

  disposeProvider();
  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('duplicate ids and malformed providers are rejected', () => {
  const { lyrics, player } = setup();
  lyrics.api.register(provider('dup', 1, async () => null));
  assert.throws(() => lyrics.api.register(provider('dup', 2, async () => null)), (error) => {
    assert.ok(error instanceof ServiceError);
    assert.equal(error.code, 'INVALID_ARGUMENT');
    return true;
  });
  assert.throws(() => lyrics.api.register({ id: '', priority: 1, get() {} }), /id/);
  assert.throws(() => lyrics.api.register({ id: 'bad id', priority: 1, get() {} }), /id/);
  assert.throws(() => lyrics.api.register({ id: 'ok', priority: Number.NaN, get() {} }), /priority/);
  assert.throws(() => lyrics.api.register({ id: 'ok2', priority: 1 }), /get/);
  assert.throws(() => lyrics.api.register({ id: 'ok3', priority: 1, timeoutMs: -1, get() {} }), /timeoutMs/);
  lyrics.dispose();
  player.dispose();
});

test('unregistering removes the provider and is idempotent', async () => {
  const { lyrics, player, service } = setup();
  let calls = 0;
  const dispose = lyrics.api.register(provider('temp', 1, async () => (calls += 1, lrc('temp'))));
  assert.equal((await lyrics.api.getForTrack({ trackId: 'one' })).lines[0].text, 'temp');
  dispose();
  dispose();
  assert.equal(await lyrics.api.getForTrack({ trackId: 'one' }), null);
  assert.equal(calls, 1);
  assert.equal(await player.api.getPlaybackState(), 'paused', 'unregistering never touches playback');

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('lookup validates the track id and reports missing tracks', async () => {
  const { lyrics, player, service } = setup();
  await assert.rejects(lyrics.api.getForTrack({}), (error) => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(lyrics.api.getForTrack({ trackId: '' }), (error) => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(lyrics.api.getForTrack({ trackId: 'ghost' }), (error) => error.code === 'NOT_FOUND');

  await service.removeTracks(['one']);
  await assert.rejects(lyrics.api.getForTrack({ trackId: 'one' }), (error) => error.code === 'NOT_FOUND');

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('documents are cached until the provider set changes', async () => {
  const { lyrics, player, service } = setup();
  let calls = 0;
  lyrics.api.register(provider('cached', 1, async () => (calls += 1, lrc('first'))));

  const first = await lyrics.api.getForTrack({ trackId: 'one' });
  const second = await lyrics.api.getForTrack({ trackId: 'one' });
  assert.equal(calls, 1);
  assert.equal(first, second, 'the cached document is reused');

  // A new provider invalidates documents produced by the previous set.
  lyrics.api.register(provider('better', 10, async () => lrc('better')));
  const third = await lyrics.api.getForTrack({ trackId: 'one' });
  assert.equal(third.lines[0].text, 'better');
  assert.equal(calls, 1);

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('unregistering a provider invalidates its cached documents', async () => {
  const { lyrics, player, service } = setup();
  let calls = 0;
  const dispose = lyrics.api.register(provider('stale', 1, async () => (calls += 1, lrc('stale'))));
  assert.equal((await lyrics.api.getForTrack({ trackId: 'one' })).lines[0].text, 'stale');

  dispose();
  assert.equal(await lyrics.api.getForTrack({ trackId: 'one' }), null);
  assert.equal(calls, 1);

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('queue changes invalidate cached documents for re-imported tracks', async () => {
  const { lyrics, player, service } = setup();
  let calls = 0;
  lyrics.api.register(provider('cached', 1, async () => (calls += 1, lrc(`v${calls}`))));

  assert.equal((await lyrics.api.getForTrack({ trackId: 'one' })).lines[0].text, 'v1');
  assert.equal((await lyrics.api.getForTrack({ trackId: 'one' })).lines[0].text, 'v1');
  assert.equal(calls, 1);

  // Importing or editing the queue changes `queueRevision`, so a sidecar that
  // changed on disk is picked up instead of serving the previous document.
  await player.api.queue.add({ trackIds: ['one'] });
  assert.equal((await lyrics.api.getForTrack({ trackId: 'one' })).lines[0].text, 'v2');
  assert.equal(calls, 2);

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('concurrent lookups for one track share a single query', async () => {
  const { lyrics, player, service } = setup();
  let calls = 0;
  let release;
  lyrics.api.register(provider('slow', 1, async () => {
    calls += 1;
    await new Promise((resolve) => {
      release = resolve;
    });
    return lrc('slow');
  }));

  const pending = Promise.all([
    lyrics.api.getForTrack({ trackId: 'one' }),
    lyrics.api.getForTrack({ trackId: 'one' }),
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  release();
  const [first, second] = await pending;
  assert.equal(calls, 1);
  assert.equal(first, second);
  assert.equal(first.lines[0].text, 'slow');

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('tracks keep separate documents and never overwrite each other', async () => {
  const { lyrics, player, service } = setup();
  lyrics.api.register(provider('by-track', 1, async ({ track }) => lrc(`for ${track.id}`)));

  const one = await lyrics.api.getForTrack({ trackId: 'one' });
  const two = await lyrics.api.getForTrack({ trackId: 'two' });
  assert.equal(one.lines[0].text, 'for one');
  assert.equal(two.lines[0].text, 'for two');
  assert.equal((await lyrics.api.getForTrack({ trackId: 'one' })).lines[0].text, 'for one');

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('a scope releases providers with the plugin that registered them', async () => {
  const { lyrics, player, service } = setup();
  const disposers = [];
  const scope = {
    effect(setup) {
      const dispose = setup();
      disposers.push(dispose);
      return dispose;
    },
  };
  lyrics.api.register(provider('scoped', 1, async () => lrc('scoped')), { scope });
  assert.equal((await lyrics.api.getForTrack({ trackId: 'one' })).lines[0].text, 'scoped');

  disposers[0]();
  assert.equal(await lyrics.api.getForTrack({ trackId: 'one' }), null);

  const brokenScope = {
    effect() {
      throw new Error('inactive fiber');
    },
  };
  assert.throws(
    () => lyrics.api.register(provider('broken-scope', 1, async () => null), { scope: brokenScope }),
    /inactive fiber/,
  );
  assert.equal(await lyrics.api.getForTrack({ trackId: 'one' }), null);

  lyrics.dispose();
  player.dispose();
  await service.dispose();
});

test('an empty player has no lyrics to resolve', async () => {
  const harness = createService();
  const player = createPlayerApi(harness.service);
  const lyrics = createLyricsService({ player: player.api });
  let calls = 0;
  lyrics.api.register(provider('unused', 1, async () => (calls += 1, lrc('never'))));

  assert.equal(await player.api.getCurrentTrack(), null);
  await assert.rejects(lyrics.api.getForTrack({ trackId: 'one' }), (error) => error.code === 'NOT_FOUND');
  assert.equal(calls, 0, 'providers are not asked about a track that is not queued');

  lyrics.dispose();
  player.dispose();
  await harness.service.dispose();
});

test('disposing the service invalidates lookups and registration', async () => {
  const { lyrics, player, service } = setup();
  lyrics.api.register(provider('gone', 1, async () => lrc('gone')));
  lyrics.dispose();
  await assert.rejects(lyrics.api.getForTrack({ trackId: 'one' }), (error) => error.code === 'PLUGIN_INACTIVE');
  assert.throws(() => lyrics.api.register(provider('after', 1, async () => null)), (error) => error.code === 'PLUGIN_INACTIVE');
  assert.doesNotThrow(() => lyrics.dispose());
  player.dispose();
  await service.dispose();
});
