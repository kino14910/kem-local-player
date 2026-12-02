import type { DesktopMediaState, DesktopMediaSession } from '@kem/client-api';
import type {
  PlaybackState,
  PlayerApi,
  PlayerEvent,
  PlayerTrack,
} from '@kem/plugin-api';

/**
 * Project the public player API into tray-friendly state.
 *
 * Only `track.changed` and `state.changed` are subscribed; progress events are
 * ignored so the tray never rebuilds per playback tick. Callers own disposal
 * through KEM's capability registration, which runs before the player service
 * is invalidated.
 */
export function createDesktopMediaSession(
  player: PlayerApi,
): DesktopMediaSession {
  let state: DesktopMediaState = { track: null, playback: 'stopped' };
  let disposed = false;
  let seenTrack = false;
  let seenPlayback = false;
  const listeners = new Set<(state: DesktopMediaState) => void>();

  const update = (next: DesktopMediaState) => {
    state = next;
    for (const listener of [...listeners]) {
      try {
        listener(state);
      } catch (error) {
        console.error(error);
      }
    }
  };

  const subscription = player.subscribe({
    events: ['track.changed', 'state.changed'],
    listener: (event) => {
      if (disposed) return;
      if (event.type === 'track.changed') seenTrack = true;
      if (event.type === 'state.changed') seenPlayback = true;
      update(applyEvent(state, event));
    },
  });

  // Fill only the fields that have not already received a newer event.
  const initial = player
    .getSnapshot()
    .then((snapshot) => {
      if (disposed || (seenTrack && seenPlayback)) return;
      update({
        track: seenTrack ? state.track : toTrack(snapshot.currentTrack),
        playback: seenPlayback ? state.playback : toPlayback(snapshot.state),
      });
    })
    .catch((error) => {
      console.warn('无法读取播放器初始状态', error);
    });

  const assertActive = () => {
    if (disposed) throw new Error('Desktop media session is inactive');
  };

  return {
    id: 'local-player',
    async getState() {
      assertActive();
      await initial;
      assertActive();
      return state;
    },
    subscribe(listener) {
      assertActive();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    play: async () => {
      assertActive();
      await player.play();
    },
    pause: async () => {
      assertActive();
      await player.pause();
    },
    stop: async () => {
      assertActive();
      await player.stop();
    },
    previous: async () => {
      assertActive();
      await player.previous();
    },
    next: async () => {
      assertActive();
      await player.next();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      subscription.unsubscribe();
    },
  };
}

function applyEvent(state: DesktopMediaState, event: PlayerEvent) {
  if (event.type === 'state.changed')
    return { ...state, playback: toPlayback(event.state) };
  if (event.type === 'track.changed')
    return { ...state, track: toTrack(event.track) };
  return state;
}

function toTrack(track: PlayerTrack | null) {
  if (!track) return null;
  const artist = track.artist.trim();
  return {
    id: track.id,
    title: track.title,
    ...(artist ? { artist } : {}),
  };
}

function toPlayback(state: PlaybackState): DesktopMediaState['playback'] {
  if (state === 'playing' || state === 'paused' || state === 'loading')
    return state;
  if (state === 'buffering') return 'loading';
  return 'stopped';
}
