/**
 * Reference consumer plugin for the Local Player API (Phase 1).
 *
 * It is intentionally dependency-free: only public types from
 * `@kem/plugin-api` are imported, never `src/core` or `src/player-store.ts`.
 * Copy this file into a real plugin and keep `inject: ['player']`.
 */
import type {
  PlayerApi,
  PlaybackClock,
  PlayerEvent,
} from '../../packages/plugin-api/src/index.ts';

/**
 * The subset of a Cordis context this plugin uses. Typing it locally keeps the
 * example free of renderer internals; a real plugin can instead augment
 * `@deepseek-ai/cordis` with `interface Context { player: PlayerApi }`.
 */
export interface PlayerConsumerContext {
  readonly player: PlayerApi;
  effect(setup: () => unknown): unknown;
}

/** Wall-clock independent "now", matching the clock's monotonic anchor. */
export function monotonicNow(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/**
 * Extrapolate the playhead from a {@link PlaybackClock}. Lyrics UIs call this
 * in their own animation loop instead of subscribing to `progress` events.
 */
export function positionOf(clock: PlaybackClock, now = monotonicNow()): number {
  if (clock.rate === 0) return clock.positionSeconds;
  const elapsed = Math.max(0, (now - clock.anchorMonotonicMs) / 1000);
  return clock.positionSeconds + elapsed * clock.rate;
}

export default {
  // Cordis starts this plugin only while `local-player` provides `player`,
  // and unloads it again when that service disappears.
  inject: ['player'],

  apply(ctx: PlayerConsumerContext) {
    const log = (event: PlayerEvent) => {
      if (event.type === 'track.changed') {
        console.info(`[player-consumer] track → ${event.track?.title ?? '(none)'}`);
        return;
      }
      console.info(
        `[player-consumer] ${event.type} #${event.sequence} at ${event.emittedAt}`,
        'state' in event ? event.state : '',
      );
    };

    // `scope: ctx` ties the subscription to this plugin's Fiber: unloading the
    // plugin releases it even if the code below forgets to unsubscribe.
    const subscription = ctx.player.subscribe({
      events: ['track.changed', 'state.changed'],
      listener: log,
      scope: ctx,
    });

    // A slow poll is enough for a lyrics-style UI: the clock extrapolates
    // between reads, so no high-frequency `progress` subscription is needed.
    const timer = setInterval(() => {
      void ctx.player
        .getClock()
        .then((clock) => {
          if (!clock.trackId) return;
          console.info(
            `[player-consumer] ${clock.trackId} @ ${positionOf(clock).toFixed(2)}s (${clock.state})`,
          );
        })
        // The service may unload between the tick and the resolution.
        .catch(() => {});
    }, 1_000);

    const toggle = async () => {
      const state = await ctx.player.getPlaybackState();
      if (state === 'playing' || state === 'buffering') await ctx.player.pause();
      else await ctx.player.play();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'F8') return;
      event.preventDefault();
      void toggle().catch((error: unknown) => console.warn('[player-consumer]', error));
    };

    if (typeof window !== 'undefined') window.addEventListener('keydown', onKeyDown);

    // Everything this plugin created is released with its Fiber.
    ctx.effect(() => () => {
      clearInterval(timer);
      if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeyDown);
      subscription.unsubscribe();
    });

    // Read the current state once so a consumer can render immediately.
    void ctx.player
      .getSnapshot()
      .then((snapshot) => {
        console.info(
          `[player-consumer] ready: ${snapshot.currentTrack?.title ?? 'nothing playing'} (${snapshot.state})`,
        );
      })
      .catch(() => {});
  },
};
