import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createService, hydrate, makeTrack } from './player-fixture.mjs';
import {
  FULL_PLAYER_CAPABILITIES,
  PlayerApiError,
  createPlayerApi,
  registerPlayerApi,
} from '../src/client/services/player-api.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));

async function rejectsWith(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof PlayerApiError, `expected PlayerApiError, got ${error}`);
    assert.equal(error.code, code);
    return true;
  });
}

function setup({ tracks = [makeTrack('one'), makeTrack('two')], current = 0 } = {}) {
  const harness = createService();
  hydrate(harness.service, tracks, current);
  const api = createPlayerApi(harness.service);
  return { ...harness, api: api.api, controller: api };
}

test('reads expose immutable public data and never leak internal state', async () => {
  const { service, api, controller } = setup({
    tracks: [
      makeTrack('one', { cover: 'blob:cover-one', coverMimeType: 'image/png', relativePath: 'A/01.mp3' }),
      makeTrack('two'),
    ],
    current: 1,
  });
  service.setState({ ...service.getState(), error: { code: 'decode', message: 'bad', fatal: false } });

  const snapshot = await api.getSnapshot();
  assert.equal(snapshot.state, 'paused');
  assert.equal(snapshot.currentTrack.id, 'two');
  assert.equal(snapshot.sessionId.length > 0, true);
  assert.equal(snapshot.queueRevision, service.getState().queueRevision);
  assert.deepEqual(snapshot.error, { code: 'decode', message: 'bad', fatal: false });

  // No internal references: the snapshot is a value copy, not the live state.
  assert.notEqual(snapshot.error, service.getState().error);
  assert.equal('tracks' in snapshot, false);
  assert.equal('url' in snapshot.currentTrack, false);
  assert.equal('lyrics' in snapshot.currentTrack, false);
  assert.equal('relativePath' in snapshot.currentTrack, false);
  assert.equal('name' in snapshot.currentTrack, false);
  assert.deepEqual(snapshot.currentTrack.source, { id: 'audio:two', kind: 'audio' });

  // Frozen at every level, so a consumer cannot mutate shared data.
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.clock), true);
  assert.equal(Object.isFrozen(snapshot.currentTrack), true);
  assert.equal(Object.isFrozen(snapshot.currentTrack.source), true);
  assert.throws(() => {
    snapshot.state = 'playing';
  }, TypeError);

  service.setState({ ...service.getState(), position: 42 });
  assert.equal(snapshot.progress.position, 0, 'snapshot must not track later state');

  const first = await api.getCurrentTrack();
  assert.equal(first.artwork, undefined);
  assert.equal((await api.getVolume()).value, 0.8);
  assert.deepEqual(await api.getCapabilities(), FULL_PLAYER_CAPABILITIES);

  hydrate(service, [makeTrack('three', { cover: 'blob:cover-three' })]);
  const covered = await api.getCurrentTrack();
  assert.deepEqual(covered.artwork, { id: 'three', mimeType: 'image/*' });
  assert.equal(JSON.stringify(covered).includes('blob:'), false, 'blob URLs never cross the API');

  controller.dispose();
});

test('queue pages clamp paging and reject invalid bounds', async () => {
  const tracks = ['a', 'b', 'c', 'd'].map((id) => makeTrack(id));
  const { api, controller, service } = setup({ tracks });

  const all = await api.queue.get();
  assert.equal(all.total, 4);
  assert.deepEqual(all.items.map((item) => item.id), ['a', 'b', 'c', 'd']);
  assert.equal(all.revision, service.getState().queueRevision);
  assert.equal(Object.isFrozen(all.items), true);

  const page = await api.queue.get({ offset: 1, limit: 2 });
  assert.deepEqual(page.items.map((item) => item.id), ['b', 'c']);
  assert.equal(page.total, 4);
  assert.deepEqual((await api.queue.get({ limit: 0 })).items, []);
  assert.deepEqual((await api.queue.get({ offset: 9 })).items, []);

  await rejectsWith(api.queue.get({ offset: -1 }), 'INVALID_ARGUMENT');
  await rejectsWith(api.queue.get({ limit: Number.NaN }), 'INVALID_ARGUMENT');
  controller.dispose();
});

test('queue mutations preserve the current track and bump the revision', async () => {
  const { api, controller, service } = setup({
    tracks: ['a', 'b', 'c'].map((id) => makeTrack(id)),
    current: 0,
  });
  const changes = [];
  const subscription = api.subscribe({
    events: ['queue.changed', 'track.changed'],
    listener: (event) => changes.push(event.type),
  });

  const queueIds = () => service.getState().queue.map((entry) => entry.track.id);
  const libraryIds = () => service.getState().tracks.map((track) => track.id);
  const before = (await api.queue.get()).revision;
  await api.queue.move({ trackId: 'a', toIndex: 2 });
  assert.deepEqual(queueIds(), ['b', 'c', 'a']);
  assert.equal(queueIds()[service.getState().current], 'a');
  assert.deepEqual(libraryIds(), ['a', 'b', 'c'], 'queue moves must not reorder the library');
  assert.equal((await api.queue.get()).revision > before, true);

  await api.queue.add({ trackIds: ['a'], position: { kind: 'next' } });
  const ids = queueIds();
  assert.equal(ids[service.getState().current + 1], 'a');
  assert.equal(ids.length, 4);
  assert.deepEqual(libraryIds(), ['a', 'b', 'c'], 'queue adds must not duplicate library entries');

  // Unknown ids reject and leave the queue and its revision untouched.
  const revision = service.getState().queueRevision;
  await rejectsWith(api.queue.add({ trackIds: ['missing'] }), 'NOT_FOUND');
  await rejectsWith(api.queue.move({ trackId: 'missing', toIndex: 0 }), 'NOT_FOUND');
  await rejectsWith(api.queue.play({ trackId: 'missing' }), 'NOT_FOUND');
  assert.equal(service.getState().queueRevision, revision);
  assert.equal(queueIds().length, 4);

  // Removing an already absent entry is a no-op, not an error.
  await api.queue.remove({ trackIds: ['missing'] });
  assert.equal(service.getState().queueRevision, revision);

  await api.queue.clear({ keepCurrent: true });
  assert.deepEqual(queueIds(), ['a']);
  assert.deepEqual(libraryIds(), ['a', 'b', 'c']);
  assert.equal(service.getState().status, 'paused');

  await api.queue.remove({ trackIds: ['a'] });
  assert.equal(service.getState().current, -1);
  assert.equal(service.getState().status, 'idle');
  assert.deepEqual(libraryIds(), ['a', 'b', 'c']);
  assert.ok(changes.includes('queue.changed'));
  assert.ok(changes.includes('track.changed'));

  subscription.unsubscribe();
  controller.dispose();
});

test('transport controls drive the shared engine and stop keeps the track', async () => {
  const { api, controller, service, engines, advance } = setup();
  await api.play();
  assert.equal(engines.length, 1);
  assert.equal(engines[0].loads.at(-1).track.id, 'one');
  assert.equal(await api.getPlaybackState(), 'playing');

  advance(1_000);
  await api.pause();
  assert.equal(engines[0].paused, 1);
  assert.equal(await api.getPlaybackState(), 'paused');

  await api.stop();
  assert.equal(engines[0].stopped >= 1, true);
  assert.equal(await api.getPlaybackState(), 'stopped');
  assert.equal((await api.getProgress()).position, 0);
  assert.equal((await api.getCurrentTrack()).id, 'one');

  await api.play();
  await api.next();
  assert.equal((await api.getCurrentTrack()).id, 'two');
  await api.previous();
  assert.equal((await api.getCurrentTrack()).id, 'one');

  await rejectsWith(api.play({ trackId: 'missing' }), 'NOT_FOUND');
  assert.equal((await api.getCurrentTrack()).id, 'one');
  controller.dispose();
  await service.dispose();
});

test('control arguments are validated before touching playback', async () => {
  const { api, controller, service, engines } = setup();

  await rejectsWith(api.seek({ seconds: -1 }), 'INVALID_ARGUMENT');
  await rejectsWith(api.seek({ seconds: Number.POSITIVE_INFINITY }), 'INVALID_ARGUMENT');
  await rejectsWith(api.setVolume({}), 'INVALID_ARGUMENT');
  await rejectsWith(api.setVolume({ volume: 0.5, muted: false }), 'INVALID_ARGUMENT');
  await rejectsWith(api.setVolume({ volume: 1.5 }), 'INVALID_ARGUMENT');
  await rejectsWith(api.setVolume({ volume: '0.5' }), 'INVALID_ARGUMENT');
  await rejectsWith(api.setVolume({ muted: 'yes' }), 'INVALID_ARGUMENT');
  assert.equal((await api.getVolume()).value, 0.8);
  assert.deepEqual(engines, [], 'invalid input must not create an audio engine');

  await api.play();
  const progress = await api.seek({ seconds: 999 });
  assert.deepEqual(progress, { position: 120, duration: 120 });
  assert.deepEqual(engines[0].seeks, [120]);

  await api.setVolume({ volume: 0.4 });
  assert.deepEqual(await api.getVolume(), { value: 0.4, muted: false });
  await api.setVolume({ muted: true });
  assert.deepEqual(await api.getVolume(), { value: 0.4, muted: true });
  assert.deepEqual(engines[0].volumes.at(-1), 0);

  controller.dispose();
  await service.dispose();
});

test('subscriptions filter by type and deliver ordered frozen events', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { api, controller, service, engines, advance } = setup();
  const all = [];
  const volumeOnly = [];
  const clockOnly = [];
  const subscription = api.subscribe({ listener: (event) => all.push(event) });
  const volumeSubscription = api.subscribe({
    events: ['volume.changed'],
    listener: (event) => volumeOnly.push(event),
  });
  const progressSubscription = api.subscribe({
    events: ['progress'],
    listener: (event) => clockOnly.push(event),
  });
  // A throwing listener must not break delivery to the others.
  api.subscribe({
    events: ['volume.changed'],
    listener: () => {
      throw new Error('consumer bug');
    },
  });

  await api.play();
  advance(500);
  await api.seek({ seconds: 10 });
  await api.setVolume({ volume: 0.2 });
  await api.queue.add({ trackIds: ['two'] });
  engines[0].finish();
  await tick();

  const types = all.map((event) => event.type);
  for (const type of ['track.changed', 'state.changed', 'progress', 'volume.changed', 'queue.changed', 'ended']) {
    assert.ok(types.includes(type), `missing ${type} in ${types.join(',')}`);
  }
  assert.deepEqual(volumeOnly.map((event) => event.type), ['volume.changed']);
  assert.ok(clockOnly.length > 0);
  assert.ok(clockOnly.every((event) => event.type === 'progress' && event.clock.sessionId === event.sessionId));

  const sequences = all.map((event) => event.sequence);
  assert.deepEqual(sequences, [...sequences].sort((a, b) => a - b));
  assert.equal(new Set(sequences).size, sequences.length);
  assert.equal(new Set(all.map((event) => event.sessionId)).size, 1);
  assert.ok(all.every((event) => Number.isFinite(event.emittedAt)));
  assert.equal(Object.isFrozen(all[0]), true);
  assert.ok(all.every((event) => Object.isFrozen(event)));

  subscription.unsubscribe();
  volumeSubscription.unsubscribe();
  progressSubscription.unsubscribe();
  controller.dispose();
  await service.dispose();
});

test('unsubscribe is idempotent and stops delivery immediately', async () => {
  const { api, controller, service } = setup();
  const events = [];
  const subscription = api.subscribe({ listener: (event) => events.push(event.type) });
  await api.setVolume({ volume: 0.5 });
  const delivered = events.length;

  subscription.unsubscribe();
  assert.equal(subscription.closed, true);
  assert.doesNotThrow(() => subscription.unsubscribe());
  await api.setVolume({ volume: 0.6 });
  assert.equal(events.length, delivered);

  controller.dispose();
  await service.dispose();
});

test('clock extrapolates while playing and re-anchors on every transport change', async () => {
  const { api, controller, service, advance } = setup();

  await api.play();
  advance(2_000);
  const playing = await api.getClock();
  assert.equal(playing.rate, 1);
  assert.equal(playing.state, 'playing');
  assert.equal(playing.trackId, 'one');
  assert.equal(playing.positionSeconds, 2);
  assert.equal(playing.anchorMonotonicMs, 2_000);
  assert.equal((await api.getProgress()).position, 2);

  await api.pause();
  advance(5_000);
  const paused = await api.getClock();
  assert.equal(paused.rate, 0);
  assert.equal(paused.positionSeconds, playing.positionSeconds, 'paused clocks must not advance');

  const sought = await api.seek({ seconds: 30 });
  const afterSeek = await api.getClock();
  assert.equal(afterSeek.positionSeconds, 30);
  assert.equal(sought.position, 30);
  assert.equal(afterSeek.anchorMonotonicMs, 7_000);

  await api.play();
  advance(1_000);
  await api.next();
  const afterTrack = await api.getClock();
  assert.equal(afterTrack.trackId, 'two');
  assert.equal(afterTrack.positionSeconds, 0);
  assert.equal(afterTrack.sessionId, playing.sessionId, 'a track change stays inside one session');

  const before = (await api.getSnapshot()).sessionId;
  await service.dispose();
  const after = await api.getSnapshot();
  assert.notEqual(after.sessionId, before);
  assert.equal(after.state, 'idle');
  assert.equal(after.clock.trackId, null);
  controller.dispose();
});

test('capabilities gate each area without hiding the capability map', async () => {
  const { service, controller } = setup();
  const readOnly = createPlayerApi(service, { capabilities: { ...FULL_PLAYER_CAPABILITIES, read: false } });
  assert.deepEqual(await readOnly.api.getCapabilities(), {
    read: false,
    control: true,
    queueWrite: true,
    clock: true,
  });
  await rejectsWith(readOnly.api.getSnapshot(), 'PERMISSION_DENIED');
  await rejectsWith(readOnly.api.getCurrentTrack(), 'PERMISSION_DENIED');
  await rejectsWith(readOnly.api.queue.get(), 'PERMISSION_DENIED');
  assert.throws(() => readOnly.api.subscribe({ listener() {} }), (error) => error.code === 'PERMISSION_DENIED');
  readOnly.dispose();

  const noControl = createPlayerApi(service, { capabilities: { ...FULL_PLAYER_CAPABILITIES, control: false } });
  await rejectsWith(noControl.api.play(), 'PERMISSION_DENIED');
  await rejectsWith(noControl.api.pause(), 'PERMISSION_DENIED');
  await rejectsWith(noControl.api.seek({ seconds: 1 }), 'PERMISSION_DENIED');
  await rejectsWith(noControl.api.setVolume({ volume: 0.1 }), 'PERMISSION_DENIED');
  assert.equal((await noControl.api.getPlaybackState()), 'paused');
  noControl.dispose();

  const noQueueWrite = createPlayerApi(service, {
    capabilities: { ...FULL_PLAYER_CAPABILITIES, queueWrite: false },
  });
  await rejectsWith(noQueueWrite.api.queue.add({ trackIds: ['one'] }), 'PERMISSION_DENIED');
  await rejectsWith(noQueueWrite.api.queue.clear(), 'PERMISSION_DENIED');
  assert.equal((await noQueueWrite.api.queue.get()).total, 2);
  noQueueWrite.dispose();

  const noClock = createPlayerApi(service, { capabilities: { ...FULL_PLAYER_CAPABILITIES, clock: false } });
  await rejectsWith(noClock.api.getClock(), 'PERMISSION_DENIED');
  assert.equal((await noClock.api.getSnapshot()).clock.rate, 0);
  noClock.dispose();

  controller.dispose();
});

test('disposing the service invalidates the api and releases listeners', async () => {
  const { api, controller, service } = setup();
  const events = [];
  api.subscribe({ listener: (event) => events.push(event.type) });
  await api.play();
  const playingTrack = (await api.getCurrentTrack()).id;
  const delivered = events.length;

  controller.dispose();
  await api.setVolume({ volume: 0.1 }).catch(() => {});
  assert.equal(events.length, delivered, 'no delivery after disposal');
  for (const call of [
    () => api.getSnapshot(),
    () => api.getCapabilities(),
    () => api.play(),
    () => api.queue.get(),
  ]) {
    await rejectsWith(call(), 'PLUGIN_INACTIVE');
  }
  assert.throws(() => api.subscribe({ listener() {} }), (error) => error.code === 'PLUGIN_INACTIVE');
  assert.doesNotThrow(() => controller.dispose());

  // Disposing the API never tears down the player itself.
  assert.equal((await service.getCurrentTrack()).id, playingTrack);
  assert.equal(service.getPlaybackState(), 'playing');
  await service.dispose();
});

test('registerPlayerApi publishes once and refuses a duplicate', () => {
  const { service, controller } = setup();
  const provided = new Map();
  const effects = [];
  const host = {
    provide(name, value) {
      provided.set(name, value);
      return () => provided.delete(name);
    },
    effect(setup) {
      effects.push(setup());
      return () => {};
    },
  };

  registerPlayerApi(host, controller);
  assert.equal(provided.get('player'), controller.api);
  assert.equal(effects.length, 1);

  const withGet = { ...host, get: (name) => (name === 'player' ? controller.api : undefined) };
  assert.throws(() => registerPlayerApi(withGet, controller), /already provided/);

  // Fiber unload: the API is invalidated before the service disappears.
  effects[0]();
  assert.equal(provided.has('player'), true, 'service removal is owned by Cordis');
  assert.throws(() => controller.api.subscribe({ listener() {} }), (error) => error.code === 'PLUGIN_INACTIVE');
  service.dispose();
});

test('an empty player answers reads without creating an audio session', async () => {
  const { service, engines } = createService();
  const api = createPlayerApi(service);

  const snapshot = await api.api.getSnapshot();
  assert.equal(snapshot.state, 'idle');
  assert.equal(snapshot.currentTrack, null);
  assert.deepEqual(snapshot.progress, { position: 0, duration: 0 });
  assert.equal(snapshot.clock.trackId, null);
  assert.equal(snapshot.clock.rate, 0);
  assert.equal(snapshot.queueRevision, 0);
  assert.equal(snapshot.error, null);

  assert.equal(await api.api.getCurrentTrack(), null);
  assert.equal(await api.api.getPlaybackState(), 'idle');
  assert.equal((await api.api.queue.get()).total, 0);

  // Transport calls are harmless before anything is queued.
  await api.api.play();
  await api.api.pause();
  await api.api.stop();
  await api.api.next();
  await api.api.previous();
  assert.deepEqual(await api.api.seek({ seconds: 5 }), { position: 0, duration: 0 });
  assert.equal(engines.length, 0, 'no audio session is created by idle calls');
  assert.equal(service.getState().status, 'idle');
  assert.equal(service.getState().current, -1);

  api.dispose();
  await service.dispose();
});

test('seek keeps sub-second precision', async () => {
  const { api, controller, service, engines } = setup();
  await api.play();
  const progress = await api.seek({ seconds: 30.75 });
  assert.equal(progress.position, 30.75);
  assert.deepEqual(engines[0].seeks, [30.75]);
  assert.equal((await api.getClock()).positionSeconds, 30.75);
  controller.dispose();
  await service.dispose();
});

test('track lookups expose authorized source handles', async () => {
  const { service } = createService();
  hydrate(service, [
    makeTrack('one', { sidecar: { file: new File(['[00:01.00]x'], 'one.lrc'), name: 'one.lrc' } }),
    makeTrack('two'),
  ]);
  const { api, dispose } = createPlayerApi(service);

  const track = await api.getTrack({ trackId: 'one' });
  assert.equal(track.title, 'Title one');
  assert.deepEqual(track.source, { id: 'audio:one', kind: 'audio' });
  assert.equal(await api.getTrack({ trackId: 'missing' }), null);
  await rejectsWith(api.getTrack({}), 'INVALID_ARGUMENT');

  const sources = await api.getTrackSources({ trackId: 'one' });
  assert.deepEqual(sources, {
    audio: { id: 'audio:one', kind: 'audio' },
    lyricsSidecar: { id: 'lyrics-sidecar:one', kind: 'lyrics-sidecar' },
  });
  assert.equal(Object.isFrozen(sources), true);
  assert.equal(Object.isFrozen(sources.audio), true);
  assert.deepEqual(await api.getTrackSources({ trackId: 'two' }), {
    audio: { id: 'audio:two', kind: 'audio' },
    lyricsSidecar: null,
  });
  await rejectsWith(api.getTrackSources({ trackId: 'missing' }), 'NOT_FOUND');

  // The snapshot and the sources call agree on the audio handle.
  const snapshot = await api.getSnapshot();
  assert.deepEqual(snapshot.currentTrack.source, sources.audio);

  dispose();
  await service.dispose();
});

test('re-activation creates an independent api over the same player', async () => {
  const { service } = setup();
  const first = createPlayerApi(service);
  const second = createPlayerApi(service);
  const firstEvents = [];
  const secondEvents = [];
  first.api.subscribe({ listener: (event) => firstEvents.push(event.type) });
  second.api.subscribe({ listener: (event) => secondEvents.push(event.type) });

  await second.api.setVolume({ volume: 0.3 });
  assert.equal(firstEvents.length > 0, true);
  assert.equal(secondEvents.length > 0, true);

  first.dispose();
  await rejectsWith(first.api.getSnapshot(), 'PLUGIN_INACTIVE');
  secondEvents.length = 0;
  await second.api.setVolume({ volume: 0.4 });
  assert.ok(secondEvents.length > 0, 'the surviving api keeps its own subscriptions');
  assert.equal((await second.api.getVolume()).value, 0.4);

  second.dispose();
  await service.dispose();
});

test('a consumer scope releases its subscription when the scope unloads', async () => {
  const { api, controller, service } = setup();
  const disposers = [];
  const scope = {
    effect(setup) {
      const dispose = setup();
      disposers.push(dispose);
      return dispose;
    },
  };
  const events = [];
  const subscription = api.subscribe({ listener: (event) => events.push(event.type), scope });
  assert.equal(disposers.length, 1);

  await api.setVolume({ volume: 0.3 });
  const delivered = events.length;
  assert.ok(delivered > 0);

  disposers[0]();
  assert.equal(subscription.closed, true);
  await api.setVolume({ volume: 0.4 });
  assert.equal(events.length, delivered);
  assert.doesNotThrow(() => subscription.unsubscribe());

  // A scope that cannot register cleanup must not leave a live listener.
  const brokenScope = {
    effect() {
      throw new Error('inactive fiber');
    },
  };
  assert.throws(() => api.subscribe({ listener() {}, scope: brokenScope }), /inactive fiber/);
  await api.setVolume({ volume: 0.5 });
  assert.equal(events.length, delivered);

  controller.dispose();
  await service.dispose();
});


test('queue edits preserve the selected occurrence and clearing preserves playback progress', async () => {
  const { service, engines } = createService();
  const a = makeTrack('a');
  const b = makeTrack('b');
  hydrate(service, [a, b]);
  const { api } = createPlayerApi(service);
  await api.queue.add({ trackIds: ['a'], position: { kind: 'next' } });
  await service.playQueueAt(1);
  await service.queue.moveByIndex(1, 2);
  assert.equal(service.getState().current, 2, 'the selected duplicate keeps its identity when it moves');
  await api.seek({ seconds: 25 });
  await api.queue.clear({ keepCurrent: true });
  assert.equal((await api.getProgress()).position, 25);
  assert.equal(engines[0].stopped, 0);
  await api.queue.remove({ trackIds: ['a'] });
  assert.equal(engines[0].stopped, 1);
  await service.dispose();
});
