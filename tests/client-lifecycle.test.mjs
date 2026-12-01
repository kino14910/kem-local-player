import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context, Service } from '@deepseek-ai/cordis';
import plugin from '../dist/client.js';

const serviceNames = ['player', 'footerActions', 'lyrics', 'librarySource'];
const isInactive = (error) => error.code === 'PLUGIN_INACTIVE';

function installDocument(t) {
  const styles = new Set();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'style');
      return { dataset: {}, remove() { styles.delete(this); } };
    },
    head: { append(style) { styles.add(style); } },
  };
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  return styles;
}

async function createHost(t) {
  const root = new Context();
  t.after(() => root.fiber.dispose());
  const views = new Map();
  const media = new Map();
  const fixture = { root, views, media, failMedia: false, refusedSession: undefined };

  function contribute(ctx, target, id, value, dispose = () => {}) {
    if (target.has(id)) throw new Error(`Duplicate contribution ${id}`);
    return ctx.effect(() => {
      target.set(id, value);
      return () => {
        if (target.get(id) === value) target.delete(id);
        dispose();
      };
    });
  }

  await root.plugin(class extends Service {
    constructor(ctx) { super(ctx, 'navRail'); }
    add(item) { return contribute(this.ctx, views, item.id, item); }
  });
  await root.plugin(class extends Service {
    constructor(ctx) { super(ctx, 'surfaces'); }
    register(name, id, view) { return contribute(this.ctx, views, `${name}:${id}`, view); }
  });
  await root.plugin(class extends Service {
    constructor(ctx) { super(ctx, 'mediaSession'); }
    registerPlayer(session) {
      if (fixture.failMedia) {
        fixture.refusedSession = session;
        throw new Error('media registration refused');
      }
      return contribute(this.ctx, media, session.id, session, () => session.dispose?.());
    }
  });
  await root.plugin(class extends Service {
    constructor(ctx) {
      super(ctx, 'runtimeSnapshot');
      this.current = null;
      this.listeners = new Set();
    }
    get() { return this.current; }
    subscribe(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }
  });
  await root.plugin(class extends Service {
    constructor(ctx) {
      super(ctx, 'desktop');
      this.files = {
        pathFor: () => '',
        reveal: async (path) => ({ path, ok: false, code: 'UNAVAILABLE' }),
        trash: async (paths) => paths.map((path) => ({ path, ok: false })),
      };
    }
    openCaption() {
      return Promise.reject(new Error('caption is not used in this test'));
    }
    setSetting() {
      return Promise.resolve();
    }
  });
  return fixture;
}

function getActivation(host) {
  const nav = host.views.get('local-player');
  assert.equal(nav.label, '本地播放器');
  assert.equal(typeof nav.icon, 'function');
  assert.equal(typeof nav.view, 'function');
  const footer = host.views.get('footer:local-player');
  assert.equal(typeof footer, 'function');
  const media = host.media.get('local-player');
  assert.equal(media.id, 'local-player');
  const [player, footerActions, lyrics, librarySource] = serviceNames.map((name) => {
    const service = host.root.get(name);
    assert.ok(service, `${name} service is provided`);
    return service;
  });
  return { nav, footer, media, player, footerActions, lyrics, librarySource };
}

function assertNoActivation(host) {
  assert.equal(host.views.size, 0);
  assert.equal(host.media.size, 0);
  for (const name of serviceNames) assert.equal(host.root.get(name), undefined);
}

async function assertDisposed({ player, footerActions, lyrics, librarySource, media }) {
  await assert.rejects(player.getSnapshot(), isInactive);
  await assert.rejects(lyrics.getForTrack({ trackId: 'missing' }), isInactive);
  await assert.rejects(librarySource.open({ id: 'audio:missing', kind: 'audio' }), isInactive);
  assert.throws(() => footerActions.get('test'), /inactive/);
  await assert.rejects(media.getState(), /inactive/);
}

const footerAction = (label) => ({ id: 'test', label, icon() {}, onClick() {} });

test('a real Cordis reload recreates the player, views, and all services', async (t) => {
  const styles = installDocument(t);
  const host = await createHost(t);
  const fiber = host.root.plugin(plugin);
  await fiber.await();
  const first = getActivation(host);
  assert.equal(styles.size, 1);
  assert.equal(first.player.version, 1);
  const before = await first.player.getSnapshot();
  assert.equal(before.state, 'idle');
  assert.equal(before.currentTrack, null);
  assert.equal(before.clock.trackId, null);
  assert.deepEqual(await first.media.getState(), { track: null, playback: 'stopped' });
  await assert.rejects(first.lyrics.getForTrack({ trackId: 'missing' }), { code: 'NOT_FOUND' });
  await assert.rejects(first.librarySource.open({ id: 'audio:missing', kind: 'audio' }), { code: 'NOT_FOUND' });
  await first.player.setVolume({ volume: 0.25 });
  const style = [...styles][0];

  let consumerActivations = 0;
  let consumerDisposals = 0;
  const consumer = host.root.plugin({
    inject: ['footerActions', 'player'],
    apply(ctx) {
      ctx.footerActions.register(footerAction(`activation ${++consumerActivations}`), { scope: ctx });
      ctx.effect(() => () => { consumerDisposals += 1; });
    },
  });
  await consumer.await();
  assert.equal(first.footerActions.get('test').label, 'activation 1');

  await fiber.restart();
  await consumer.await();
  await assertDisposed(first);
  const next = getActivation(host);
  for (const property of ['player', 'footerActions', 'lyrics', 'librarySource', 'footer', 'media']) {
    assert.notEqual(next[property], first[property]);
  }
  assert.notEqual(next.nav.view, first.nav.view);
  assert.notEqual((await next.player.getSnapshot()).sessionId, before.sessionId);
  assert.equal((await next.player.getVolume()).value, 0.8);
  assert.equal(next.footerActions.get('test').label, 'activation 2');
  assert.equal(consumerDisposals, 1);
  assert.equal(styles.has(style), false);
  assert.equal(styles.size, 1);

  await fiber.dispose();
  assert.equal(styles.size, 0);
  assertNoActivation(host);
  await assertDisposed(next);
});

test('failed activation rolls back its contributions and the same fiber can recover', async (t) => {
  const styles = installDocument(t);
  const host = await createHost(t);
  host.failMedia = true;
  const fiber = host.root.plugin(plugin);
  await assert.rejects(fiber.await(), /media registration refused/);
  assertNoActivation(host);
  assert.equal(styles.size, 0);
  assert.ok(host.refusedSession);
  await assert.rejects(host.refusedSession.getState(), /inactive/);

  host.failMedia = false;
  await fiber.update(undefined);
  assert.equal(styles.size, 1);
  const activation = getActivation(host);
  await fiber.dispose();
  assertNoActivation(host);
  assert.equal(styles.size, 0);
  await assertDisposed(activation);
});

test('two Contexts activate the same module with independent stores and cleanup', async (t) => {
  const styles = installDocument(t);
  const a = await createHost(t);
  const b = await createHost(t);
  const aFiber = a.root.plugin(plugin);
  const bFiber = b.root.plugin(plugin);
  await Promise.all([aFiber.await(), bFiber.await()]);
  const first = getActivation(a);
  const second = getActivation(b);
  assert.equal(styles.size, 2);
  assert.notEqual(first.nav.view, second.nav.view);
  assert.notEqual(first.footer, second.footer);
  assert.notEqual((await first.player.getSnapshot()).sessionId, (await second.player.getSnapshot()).sessionId);
  await first.player.setVolume({ volume: 0.2 });
  await second.player.setVolume({ volume: 0.5 });
  first.footerActions.register(footerAction('from A'));
  second.footerActions.register(footerAction('from B'));
  assert.equal(first.footerActions.get('test').label, 'from A');
  assert.equal(second.footerActions.get('test').label, 'from B');
  assert.equal((await first.player.getVolume()).value, 0.2);
  assert.equal((await second.player.getVolume()).value, 0.5);

  await aFiber.dispose();
  assertNoActivation(a);
  await assertDisposed(first);
  assert.equal(styles.size, 1);
  assert.equal(second.footerActions.get('test').label, 'from B');
  assert.equal((await second.player.getVolume()).value, 0.5);
  assert.deepEqual(await second.media.getState(), { track: null, playback: 'stopped' });
  await bFiber.dispose();
  assert.equal(styles.size, 0);
});
