import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { createPlayerApi, registerPlayerApi } from '../src/client/services/player-api.ts';
import { createLyricsService, registerLyricsService } from '../src/client/services/lyrics-service.ts';
import {
  createLibrarySourceApi,
  registerLibrarySourceService,
} from '../src/client/services/library-source-api.ts';
import { createService, hydrate, makeTrack } from './player-fixture.mjs';
import lyricsConsumer from '../examples/lyrics-consumer/client.ts';

const LRC = '[00:03.00]from sidecar';

function setup() {
  const harness = createService();
  hydrate(harness.service, [
    makeTrack('one', {
      file: new File(['audio'], 'one.mp3'),
      sidecar: { file: new File([LRC], 'one.lrc'), name: 'one.lrc' },
    }),
  ]);
  const player = createPlayerApi(harness.service);
  // The player only publishes services; all providers belong to lyrics plugins.
  const lyrics = createLyricsService({ player: player.api });
  const sources = createLibrarySourceApi({
    resolve: (trackId, kind) => harness.service.resolveSourceBlob(trackId, kind),
  });
  const provider = {
    name: 'local-player',
    apply(ctx) {
      registerPlayerApi(ctx, player);
      registerLyricsService(ctx, lyrics);
      registerLibrarySourceService(ctx, sources);
    },
  };
  return { ...harness, player, lyrics, sources, provider };
}

test('lyrics and librarySource resolve through Cordis injection', async (t) => {
  t.mock.method(console, 'info', () => {});
  const { provider, service } = setup();
  const ctx = new Context();
  const providerFiber = ctx.plugin(provider);
  await providerFiber.await();

  assert.equal(typeof ctx.get('lyrics')?.getForTrack, 'function');
  assert.equal(typeof ctx.get('librarySource')?.open, 'function');

  const received = [];
  const consumerFiber = ctx.plugin({
    name: 'lyrics-consumer',
    inject: ['player', 'lyrics', 'librarySource'],
    apply(ctx) {
      ctx.lyrics.register(
        {
          id: 'consumer.lrc',
          priority: 10,
          async get({ lyricsSource }) {
            if (!lyricsSource) return null;
            const reader = await ctx.librarySource.open(lyricsSource, { scope: ctx });
            const size = await reader.size();
            const bytes = await reader.read(0, size);
            reader.close();
            return {
              version: 1,
              timed: true,
              offsetSeconds: 0,
              lines: [{ at: 3, text: new TextDecoder().decode(bytes).replace(/^\[.*\]/, '') }],
            };
          },
        },
        { scope: ctx },
      );
      ctx.player.subscribe({ events: ['volume.changed'], scope: ctx, listener: (event) => received.push(event) });
    },
  });
  await consumerFiber.await();

  const lyricsApi = ctx.get('lyrics');
  const document = await lyricsApi.getForTrack({ trackId: 'one' });
  assert.equal(document.sourceId, 'consumer.lrc', 'the higher-priority consumer provider wins');
  assert.equal(document.lines[0].text, 'from sidecar');

  await ctx.get('player').setVolume({ volume: 0.3 });
  assert.equal(received.length, 1);

  // Unloading the consumer drops its provider; the player registers none.
  await consumerFiber.dispose();
  assert.equal(await lyricsApi.getForTrack({ trackId: 'one' }), null);

  await providerFiber.dispose();
  assert.equal(ctx.get('lyrics'), undefined);
  assert.equal(ctx.get('librarySource'), undefined);
  await assert.rejects(lyricsApi.getForTrack({ trackId: 'one' }), (error) => error.code === 'PLUGIN_INACTIVE');
  await service.dispose();
});

test('a dependent lyrics plugin unloads with the player services', async (t) => {
  t.mock.method(console, 'info', () => {});
  const { provider, service, player } = setup();
  const ctx = new Context();
  const providerFiber = ctx.plugin(provider);
  await providerFiber.await();

  let cleaned = false;
  const consumerFiber = ctx.plugin({
    name: 'lyrics-consumer',
    inject: ['player', 'lyrics', 'librarySource'],
    apply(ctx) {
      ctx.effect(() => () => {
        cleaned = true;
      });
    },
  });
  await consumerFiber.await();

  await providerFiber.dispose();
  assert.equal(cleaned, true);
  assert.equal(ctx.get('lyrics'), undefined);
  await assert.rejects(player.api.getSnapshot(), (error) => error.code === 'PLUGIN_INACTIVE');
  await service.dispose();
});

test('the reference lyrics consumer loads against the real services', async (t) => {
  t.mock.method(console, 'info', () => {});
  const { provider, service } = setup();
  const ctx = new Context();
  const providerFiber = ctx.plugin(provider);
  await providerFiber.await();

  const exampleFiber = ctx.plugin(lyricsConsumer);
  await exampleFiber.await();
  const lyricsApi = ctx.get('lyrics');

  // Trigger a track change so the example resolves lyrics through the service.
  await ctx.get('player').play({ trackId: 'one' });
  const deadline = Date.now() + 2_000;
  let document = null;
  while (Date.now() < deadline) {
    document = await lyricsApi.getForTrack({ trackId: 'one' });
    if (document?.sourceId === 'local-lyrics.lrc-sidecar') break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(document?.sourceId, 'local-lyrics.lrc-sidecar');
  assert.equal(document.lines[0].text, 'from sidecar');

  await exampleFiber.dispose();
  // No providers remain in the player after the example unloads.
  assert.equal(await lyricsApi.getForTrack({ trackId: 'one' }), null);

  await providerFiber.dispose();
  await service.dispose();
});
