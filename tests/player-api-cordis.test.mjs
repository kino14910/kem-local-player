import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { createPlayerApi, registerPlayerApi } from '../src/client/services/player-api.ts';
import { createService, hydrate, makeTrack } from './player-fixture.mjs';
import exampleConsumer from '../examples/player-consumer/client.ts';

function setup() {
  const harness = createService();
  hydrate(harness.service, [makeTrack('one'), makeTrack('two')]);
  const controller = createPlayerApi(harness.service);
  const provider = {
    name: 'local-player',
    apply(ctx) {
      registerPlayerApi(ctx, controller);
    },
  };
  return { ...harness, controller, provider };
}

test('a consumer plugin injects the player service through Cordis', async (t) => {
  t.mock.method(console, 'info', () => {});
  const { provider, controller, service } = setup();
  const ctx = new Context();
  const providerFiber = ctx.plugin(provider);
  await providerFiber.await();

  assert.equal(ctx.get('player'), controller.api);

  const received = [];
  let loaded = false;
  const consumer = {
    name: 'consumer',
    inject: ['player'],
    apply(ctx) {
      loaded = true;
      ctx.player.subscribe({
        events: ['volume.changed'],
        listener: (event) => received.push(event),
        scope: ctx,
      });
    },
  };
  const consumerFiber = ctx.plugin(consumer);
  await consumerFiber.await();
  assert.equal(loaded, true, 'inject must resolve before apply runs');

  await controller.api.setVolume({ volume: 0.25 });
  assert.equal(received.length, 1);
  assert.equal(received[0].volume.value, 0.25);

  // The reference example is a real plugin: load and unload it unchanged.
  const exampleFiber = ctx.plugin(exampleConsumer);
  await exampleFiber.await();
  await exampleFiber.dispose();

  await consumerFiber.dispose();
  const delivered = received.length;
  await controller.api.setVolume({ volume: 0.35 });
  assert.equal(received.length, delivered, 'unloading the consumer releases its subscription');

  // A consumer leaving never tears down the player.
  assert.equal(service.getPlaybackState(), 'paused');
  assert.equal((await controller.api.getVolume()).value, 0.35);

  await providerFiber.dispose();
  assert.equal(ctx.get('player'), undefined);
});

test('a dependent plugin unloads when the player service disappears', async (t) => {
  t.mock.method(console, 'info', () => {});
  const { provider, controller } = setup();
  const ctx = new Context();
  const providerFiber = ctx.plugin(provider);
  await providerFiber.await();

  let cleaned = false;
  const received = [];
  const consumerFiber = ctx.plugin({
    name: 'consumer',
    inject: ['player'],
    apply(ctx) {
      ctx.player.subscribe({ listener: (event) => received.push(event), scope: ctx });
      ctx.effect(() => () => {
        cleaned = true;
      });
    },
  });
  await consumerFiber.await();
  await controller.api.setVolume({ volume: 0.4 });
  assert.equal(received.length > 0, true, 'the consumer is active and receiving events');

  await providerFiber.dispose();

  assert.equal(cleaned, true, 'the consumer Fiber is torn down with its dependency');
  assert.equal(ctx.get('player'), undefined);
  const delivered = received.length;
  await controller.api.setVolume({ volume: 0.4 }).catch(() => {});
  assert.equal(received.length, delivered);
  await assert.rejects(controller.api.getSnapshot(), (error) => error.code === 'PLUGIN_INACTIVE');
  await assert.rejects(controller.api.play(), (error) => error.code === 'PLUGIN_INACTIVE');
});

test('the player refuses a second registration in the same scope', async () => {
  const { provider, controller } = setup();
  const ctx = new Context();
  const fiber = ctx.plugin(provider);
  await fiber.await();

  assert.throws(() => registerPlayerApi(ctx, controller), /already provided/);
  assert.equal(ctx.get('player'), controller.api);
  await fiber.dispose();
});
