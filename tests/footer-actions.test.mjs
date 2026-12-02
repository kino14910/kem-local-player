import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { createFooterActions } from '../src/client/services/footer-actions.ts';
import { registerService } from '../src/client/services/register-service.ts';

const icon = () => {};

function snapshot(runtime) {
  let value;
  runtime.subscribe((next) => (value = next))();
  return value;
}

function action(overrides = {}) {
  return {
    id: 'a',
    icon,
    label: 'A',
    onClick: () => {},
    ...overrides,
  };
}

test('orders, filters and updates injected buttons in one registry', () => {
  const runtime = createFooterActions();
  const values = [];
  const stop = runtime.subscribe((next) => values.push(next));

  const removeB = runtime.api.register(action({ id: 'b', order: 2 }));
  runtime.api.register(action({ id: 'a', order: 1 }));
  runtime.api.register(action({ id: 'hidden', visible: false }));
  assert.deepEqual(
    snapshot(runtime).map(({ id }) => id),
    ['a', 'b'],
  );

  runtime.api.update('b', { label: 'B2', pressed: true });
  assert.equal(runtime.api.get('b').label, 'B2');
  assert.equal(snapshot(runtime)[1].pressed, true);

  removeB();
  removeB();
  assert.deepEqual(
    snapshot(runtime).map(({ id }) => id),
    ['a'],
  );
  assert.ok(values.length >= 3);

  runtime.dispose();
  assert.deepEqual(snapshot(runtime), []);
  stop();
});

test('duplicate ids and invalid actions are rejected', () => {
  const runtime = createFooterActions();
  runtime.api.register(action());
  assert.throws(
    () => runtime.api.register(action()),
    /Duplicate footer action: a/,
  );
  assert.throws(
    () => runtime.api.register(action({ id: '', label: 'x' })),
    /1-64/,
  );
  assert.throws(
    () => runtime.api.register(action({ id: 'c', label: '' })),
    /需要 label/,
  );
  assert.throws(
    () => runtime.api.register(action({ id: 'd', onClick: 'nope' })),
    /需要 onClick/,
  );
  runtime.dispose();
});

test('a scope removes the button when its plugin unloads', () => {
  const runtime = createFooterActions();
  const cleanups = [];
  const scope = {
    effect(setup) {
      cleanups.push(setup());
      return () => {};
    },
  };
  runtime.api.register(action(), { scope });
  assert.equal(snapshot(runtime).length, 1);
  cleanups[0]();
  assert.deepEqual(snapshot(runtime), []);
  runtime.dispose();
});

test('two plugins contribute side by side and unload independently', async () => {
  const ctx = new Context();
  const runtime = createFooterActions();
  const provider = ctx.plugin({
    apply(host) {
      registerService(host, 'footerActions', runtime);
    },
  });
  await provider.await();

  const first = ctx.plugin({
    inject: ['footerActions'],
    apply(child) {
      child.footerActions.register(
        action({ id: 'lyrics.desktop', label: '桌面歌词' }),
        { scope: child },
      );
    },
  });
  const second = ctx.plugin({
    inject: ['footerActions'],
    apply(child) {
      child.footerActions.register(
        action({ id: 'other.tool', label: '其他工具', order: 1 }),
        { scope: child },
      );
    },
  });
  await Promise.all([first.await(), second.await()]);
  assert.deepEqual(
    snapshot(runtime).map(({ id }) => id),
    ['lyrics.desktop', 'other.tool'],
  );

  await first.dispose();
  assert.deepEqual(
    snapshot(runtime).map(({ id }) => id),
    ['other.tool'],
  );
  await second.dispose();
  assert.deepEqual(snapshot(runtime), []);
  await provider.dispose();
  await ctx.fiber.dispose();
});

test('the Cordis service follows the providing and consuming fibers', async () => {
  const ctx = new Context();
  const runtime = createFooterActions();
  const provider = ctx.plugin({
    apply(host) {
      registerService(host, 'footerActions', runtime);
    },
  });
  await provider.await();

  const consumer = ctx.plugin({
    inject: ['footerActions'],
    apply(child) {
      child.footerActions.register(action(), { scope: child });
    },
  });
  await consumer.await();
  assert.equal(snapshot(runtime).length, 1);

  await consumer.dispose();
  assert.deepEqual(snapshot(runtime), []);
  await provider.dispose();
  assert.equal(ctx.get('footerActions'), undefined);
  await ctx.fiber.dispose();
});
