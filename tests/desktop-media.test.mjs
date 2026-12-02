import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDesktopMediaSession } from '../src/client/services/desktop-media.ts';

function fakePlayer(initial = { state: 'paused', track: null }) {
  const listeners = new Set();
  const calls = [];
  let current = initial;
  return {
    calls,
    listeners,
    getSnapshot: async () => ({
      sessionId: 'session',
      revision: 1,
      state: current.state,
      currentTrack: current.track,
      progress: { position: 0, duration: 0 },
      clock: {
        sessionId: 'session',
        trackId: current.track?.id ?? null,
        state: current.state,
        positionSeconds: 0,
        anchorMonotonicMs: 0,
        rate: 0,
      },
      volume: { value: 1, muted: false },
      queueRevision: 0,
      error: null,
    }),
    subscribe({ events, listener }) {
      const entry = { events, listener };
      listeners.add(entry);
      return {
        id: 'sub',
        get closed() {
          return !listeners.has(entry);
        },
        unsubscribe: () => listeners.delete(entry),
      };
    },
    play: async () => calls.push('play'),
    pause: async () => calls.push('pause'),
    stop: async () => calls.push('stop'),
    previous: async () => calls.push('previous'),
    next: async () => calls.push('next'),
    emit(event) {
      for (const entry of [...listeners]) {
        if (entry.events && !entry.events.includes(event.type)) continue;
        entry.listener(event);
      }
    },
  };
}

test('projects the public player snapshot into tray state', async () => {
  const player = fakePlayer({
    state: 'buffering',
    track: { id: 'track-1', title: '夜航', artist: 'Kino' },
  });
  const session = createDesktopMediaSession(player);
  assert.deepEqual(await session.getState(), {
    track: { id: 'track-1', title: '夜航', artist: 'Kino' },
    playback: 'loading',
  });
  session.dispose();
});

test('subscribes only to track and state changes', () => {
  const player = fakePlayer();
  const session = createDesktopMediaSession(player);
  assert.equal(player.listeners.size, 1);
  assert.deepEqual([...player.listeners][0].events, [
    'track.changed',
    'state.changed',
  ]);
  session.dispose();
  assert.equal(player.listeners.size, 0);
});

test('maps track and playback events without reacting to progress', async () => {
  const player = fakePlayer();
  const session = createDesktopMediaSession(player);
  const updates = [];
  const unsubscribe = session.subscribe((state) => updates.push(state));
  await session.getState();

  player.emit({
    type: 'track.changed',
    track: { id: 'track-2', title: '静海', artist: ' ', album: '' },
  });
  player.emit({ type: 'state.changed', state: 'playing' });
  player.emit({ type: 'progress', progress: { position: 1, duration: 9 } });

  assert.deepEqual(updates.at(-1), {
    track: { id: 'track-2', title: '静海' },
    playback: 'playing',
  });
  // Empty artist is omitted rather than rendered as a blank sublabel.
  assert.equal('artist' in updates.at(-1).track, false);

  player.emit({ type: 'track.changed', track: null });
  assert.deepEqual(updates.at(-1), { track: null, playback: 'playing' });

  unsubscribe();
  session.dispose();
  assert.throws(() => session.subscribe(() => {}));
});

test('forwards transport commands to the public player API', async () => {
  const player = fakePlayer();
  const session = createDesktopMediaSession(player);
  await session.play();
  await session.pause();
  await session.stop();
  await session.previous();
  await session.next();
  assert.deepEqual(player.calls, ['play', 'pause', 'stop', 'previous', 'next']);
  session.dispose();
});
