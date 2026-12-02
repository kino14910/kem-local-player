import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebAudioEngine } from '../src/client/core/audio/engine.ts';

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
    this.calls.push(['target', value]);
  }
}

class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  type = 'peaking';
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  outputs = [];
  disconnects = 0;
  connect(node) {
    this.outputs.push(node);
  }
  disconnect() {
    this.disconnects += 1;
    this.outputs = [];
  }
}

class FakeMedia {
  volume = 1;
  muted = false;
  preload = '';
  duration = 120;
  currentTime = 0;
  paused = true;
  src = '';
  readyState = 1;
  seekable = { length: 1 };
  error = null;
  playCalls = 0;
  loadCalls = 0;
  playError = null;
  listeners = new Map();

  addEventListener(type, listener) {
    const entries = this.listeners.get(type) ?? [];
    entries.push(listener);
    this.listeners.set(type, entries);
  }

  removeEventListener(type, listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((entry) => entry !== listener));
  }

  emit(type) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }

  async play() {
    this.playCalls += 1;
    if (this.playError) throw this.playError;
    this.paused = false;
    this.emit('playing');
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.emit('pause');
  }

  removeAttribute(name) {
    if (name === 'src') this.src = '';
  }

  load() {
    this.loadCalls += 1;
  }

  listenerCount() {
    return [...this.listeners.values()].reduce((count, entries) => count + entries.length, 0);
  }
}

function installAudio(t) {
  const media = new FakeMedia();
  const contexts = [];
  class FakeAudioContext {
    state = 'running';
    currentTime = 0;
    destination = new FakeNode();
    gains = [];
    filters = [];
    analysers = [];
    sources = [];
    closeCalls = 0;

    constructor() {
      contexts.push(this);
    }

    createGain() {
      const node = new FakeNode();
      this.gains.push(node);
      return node;
    }

    createBiquadFilter() {
      const node = new FakeNode();
      this.filters.push(node);
      return node;
    }

    createAnalyser() {
      const node = new FakeNode();
      this.analysers.push(node);
      return node;
    }

    createMediaElementSource() {
      const node = new FakeNode();
      this.sources.push(node);
      return node;
    }

    async resume() {
      this.state = 'running';
    }

    async close() {
      this.closeCalls += 1;
      this.state = 'closed';
    }
  }

  const originalDocument = globalThis.document;
  globalThis.document = { createElement: () => media };
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });

  return {
    media,
    contexts,
    contextFactory: () => new FakeAudioContext(),
  };
}

function source(id = 'one') {
  return { id, url: `blob:${id}`, durationHint: 120 };
}

test('initializes lazily and builds one reusable processing graph', async (t) => {
  const { media, contexts, contextFactory } = installAudio(t);
  const engine = new WebAudioEngine({ contextFactory, fadeDurationMs: 0 });
  t.after(() => engine.dispose());

  assert.equal(contexts.length, 0);
  assert.equal(engine.getAnalyserNode(), null);
  engine.setVolume(0.4);
  engine.setEqualizer([{ frequency: 100, gainDb: 3, q: 2 }]);

  await engine.load(source(), { autoplay: false });
  const context = contexts[0];
  const [trackGain, masterGain, eqInput, eqOutput] = context.gains;
  const analyser = context.analysers[0];
  const mediaSource = context.sources[0];

  assert.equal(contexts.length, 1);
  assert.equal(context.sources.length, 1);
  assert.equal(context.gains.length, 4);
  assert.equal(context.filters.length, 10);
  assert.equal(media.volume, 1);
  assert.equal(media.muted, false);
  assert.equal(masterGain.gain.value, 0.4);
  assert.equal(context.filters[0].frequency.value, 100);
  assert.equal(context.filters[0].gain.value, 3);
  assert.equal(context.filters[0].Q.value, 2);
  assert.equal(engine.getAnalyserNode(), analyser);
  assert.equal(mediaSource.outputs[0], trackGain);
  assert.equal(trackGain.outputs[0], eqInput);
  assert.equal(eqInput.outputs[0], context.filters[0]);
  assert.equal(context.filters.at(-1).outputs[0], eqOutput);
  assert.equal(eqOutput.outputs[0], analyser);
  assert.equal(analyser.outputs[0], masterGain);
  assert.equal(masterGain.outputs[0], context.destination);
  assert.deepEqual(engine.getSnapshot(), {
    trackId: 'one',
    phase: 'ready',
    position: 0,
    duration: 120,
    volume: 0.4,
    canSeek: true,
    contextState: 'running',
    needsUserGesture: false,
    error: undefined,
  });

  for (let index = 0; index < 50; index += 1) {
    await engine.load(source(`track-${index}`), { autoplay: false });
  }
  assert.equal(contexts.length, 1);
  assert.equal(context.sources.length, 1);
  assert.equal(context.gains.length, 4);
  assert.equal(context.filters.length, 10);
  assert.equal(media.loadCalls, 51);
  await engine.play();
  assert.equal(trackGain.gain.value, 1, 'zero-duration fade must keep the track audible');
});

test('maps play, seek, pause, stop and context lifecycle states', async (t) => {
  const { media, contexts, contextFactory } = installAudio(t);
  const engine = new WebAudioEngine({ contextFactory, fadeDurationMs: 0 });
  t.after(() => engine.dispose());

  await engine.load(source());
  assert.equal(engine.getSnapshot().phase, 'playing');
  assert.equal(media.paused, false);

  await engine.seek(30);
  assert.equal(media.currentTime, 30);
  assert.equal(engine.getSnapshot().phase, 'seeking');
  media.emit('seeked');
  assert.equal(engine.getSnapshot().phase, 'playing');
  assert.equal(engine.getSnapshot().position, 30);

  await engine.pause({ durationMs: 0 });
  assert.equal(media.paused, true);
  assert.equal(engine.getSnapshot().phase, 'paused');

  engine.setVolume(0.25);
  assert.equal(contexts[0].gains[1].gain.value, 0.25);
  engine.stop();
  assert.equal(media.src, '');
  assert.equal(engine.getSnapshot().trackId, null);
  assert.equal(engine.getSnapshot().phase, 'idle');

  contexts[0].state = 'suspended';
  contexts[0].onstatechange();
  assert.equal(engine.getSnapshot().contextState, 'suspended');
  assert.equal(engine.getSnapshot().needsUserGesture, true);
});

test('a superseded load cannot overwrite the latest track or start playback', async (t) => {
  const { media, contextFactory } = installAudio(t);
  media.readyState = 0;
  const engine = new WebAudioEngine({ contextFactory, fadeDurationMs: 0 });
  t.after(() => engine.dispose());

  const first = engine.load(source('one'));
  const second = engine.load(source('two'));
  await first;
  media.readyState = 1;
  media.emit('loadedmetadata');
  await second;

  assert.equal(engine.getSnapshot().trackId, 'two');
  assert.equal(engine.getSnapshot().phase, 'playing');
  assert.equal(media.src, 'blob:two');
  assert.equal(media.playCalls, 1);
});

test('normalizes autoplay and media decode failures', async (t) => {
  const { media, contextFactory } = installAudio(t);
  const engine = new WebAudioEngine({ contextFactory, fadeDurationMs: 0 });
  t.after(() => engine.dispose());

  media.playError = new DOMException('Autoplay blocked', 'NotAllowedError');
  await engine.load(source());
  assert.equal(engine.getSnapshot().phase, 'error');
  assert.equal(engine.getSnapshot().error.code, 'autoplay-blocked');
  assert.equal(engine.getSnapshot().needsUserGesture, true);

  media.playError = null;
  await engine.load(source('two'));
  media.error = { code: 3, message: 'Invalid audio data' };
  media.emit('error');
  assert.equal(engine.getSnapshot().phase, 'error');
  assert.equal(engine.getSnapshot().error.code, 'decode');
});

test('dispose closes the context, releases media and disconnects every node', async (t) => {
  const { media, contexts, contextFactory } = installAudio(t);
  const engine = new WebAudioEngine({ contextFactory, fadeDurationMs: 0 });
  const phases = [];
  engine.subscribe((snapshot) => phases.push(snapshot.phase));
  await engine.load(source());

  await engine.dispose();
  await engine.dispose();

  assert.equal(media.src, '');
  assert.equal(media.paused, true);
  assert.equal(media.listenerCount(), 0);
  assert.equal(contexts[0].closeCalls, 1);
  assert.equal(contexts[0].onstatechange, null);
  assert.equal(engine.getAnalyserNode(), null);
  assert.equal(engine.getSnapshot().trackId, null);
  assert.ok(contexts[0].sources[0].disconnects > 0);
  assert.ok(contexts[0].gains.every((node) => node.disconnects > 0));
  assert.ok(contexts[0].filters.every((node) => node.disconnects > 0));
  assert.ok(contexts[0].analysers.every((node) => node.disconnects > 0));
  assert.equal(engine.getSnapshot().phase, 'closed');
  assert.equal(engine.getSnapshot().contextState, 'closed');
  assert.equal(phases.at(-1), 'closed');
});

test('unsupported Web Audio initialization becomes a visible engine error', async () => {
  const engine = new WebAudioEngine({
    contextFactory: () => {
      throw new Error('Web Audio API is unavailable');
    },
  });

  await assert.doesNotReject(engine.load(source()));
  assert.equal(engine.getSnapshot().phase, 'error');
  assert.equal(engine.getSnapshot().error.message, 'Web Audio API is unavailable');
  await engine.dispose();
});
