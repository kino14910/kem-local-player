import type {
  PlaybackClock,
  PlayerApi,
  PlayerCapabilities,
  PlayerEvent,
  PlayerEventType,
  PlayerSnapshot,
  PlayerTrack,
  PlayerTrackSources,
  PlaybackProgress,
  QueuePage,
  QueuePosition,
  Subscription,
  VolumeCommand,
  VolumeState,
} from '@kem/plugin-api';
import type { PlayerService } from '../core/player-service.ts';
import { PlayerApiError } from './errors.ts';
import { registerService, type ServiceHost } from './register-service.ts';

export { PlayerApiError };

/** Cordis service name consumers declare with `inject: ['player']`. */
export const PLAYER_SERVICE_NAME = 'player';

/** Public event types accepted by {@link PlayerApi.subscribe}. */
export const PLAYER_EVENT_TYPES: readonly PlayerEventType[] = Object.freeze([
  'state.changed',
  'track.changed',
  'progress',
  'volume.changed',
  'queue.changed',
  'ended',
  'error',
]);

/** Default grant: the player exposes its full surface to trusted plugins. */
export const FULL_PLAYER_CAPABILITIES: PlayerCapabilities = Object.freeze({
  read: true,
  control: true,
  queueWrite: true,
  clock: true,
});

export interface PlayerApiOptions {
  /**
   * Narrow what this instance grants. Defaults to {@link FULL_PLAYER_CAPABILITIES};
   * disabled areas reject with `PERMISSION_DENIED`.
   */
  capabilities?: PlayerCapabilities;
}

/** The published API plus the owner-only teardown used by the plugin Fiber. */
export interface PlayerApiService {
  readonly api: PlayerApi;
  /** Invalidate the API and drop every subscription. Idempotent. */
  dispose(): void;
}

const EVENT_TYPES = new Set<string>(PLAYER_EVENT_TYPES);

export function createPlayerApi(
  service: PlayerService,
  options: PlayerApiOptions = {},
): PlayerApiService {
  const capabilities = Object.freeze({ ...(options.capabilities ?? FULL_PLAYER_CAPABILITIES) });
  const subscriptions = new Set<{ close(): void }>();
  let disposed = false;

  const assertActive = () => {
    if (disposed) {
      throw new PlayerApiError(
        'PLUGIN_INACTIVE',
        'The player service has been unloaded; drop this reference and inject "player" again.',
      );
    }
  };

  const guard = async <T>(
    capability: keyof PlayerCapabilities,
    run: () => T | Promise<T>,
  ): Promise<T> => {
    assertActive();
    if (!capabilities[capability]) {
      throw new PlayerApiError('PERMISSION_DENIED', `Player capability "${capability}" is not granted.`);
    }
    return run();
  };

  const assertLibraryTrack = (value: unknown): string => {
    const id = requireString(value, 'trackId');
    if (!service.getState().tracks.some((track) => track.id === id)) {
      throw new PlayerApiError('NOT_FOUND', `Track "${id}" is not in the library.`, {
        details: { trackId: id },
      });
    }
    return id;
  };

  /** Resolve a caller-supplied id against the queue without mutating anything. */
  const assertQueueTrack = (value: unknown): string => {
    const id = requireString(value, 'trackId');
    if (!service.getState().queue.some((entry) => entry.track.id === id)) {
      throw new PlayerApiError('NOT_FOUND', `Track "${id}" is not in the queue.`, {
        details: { trackId: id },
      });
    }
    return id;
  };

  const api: PlayerApi = {
    version: 1,

    // Capabilities stay readable even when `read` is not granted: a consumer has
    // to be able to discover what it may call.
    getCapabilities: async () => {
      assertActive();
      return Object.freeze({ ...capabilities });
    },

    getSnapshot: () => guard('read', () => freezeSnapshot(service.getSnapshot())),

    getCurrentTrack: () => guard('read', () => freezeTrack(service.getCurrentTrack())),

    getTrack: (input) =>
      guard('read', () => freezeTrack(service.getPublicTrack(requireString(input?.trackId, 'trackId')))),

    getTrackSources: (input) =>
      guard('read', () => {
        const trackId = requireString(input?.trackId, 'trackId');
        if (!service.getPublicTrack(trackId)) {
          throw new PlayerApiError('NOT_FOUND', `Track "${trackId}" is not in the queue.`, {
            details: { trackId },
          });
        }
        return freezeSources(service.getTrackSources(trackId));
      }),

    getPlaybackState: () => guard('read', () => service.getPlaybackState()),

    getProgress: () => guard('read', () => freezeProgress(service.getProgress())),

    getClock: () => guard('clock', () => freezeClock(service.getClock())),

    getVolume: () => guard('read', () => freezeVolume(service.getVolume())),

    play: (input) =>
      guard('control', async () => {
        if (input?.trackId === undefined) {
          await service.play();
          return;
        }
        const trackId = assertQueueTrack(input.trackId);
        await service.play({ trackId });
      }),

    pause: () => guard('control', () => service.pause()),

    stop: () => guard('control', () => service.stop()),

    next: () => guard('control', () => service.next()),

    previous: () => guard('control', () => service.previous()),

    seek: (input) =>
      guard('control', async () => {
        const seconds = requireNonNegative(input?.seconds, 'seconds');
        return freezeProgress(await service.seek(seconds));
      }),

    setVolume: (input) =>
      guard('control', () => {
        const command = normalizeVolume(input);
        // The service clamps for its own UI; the API rejects out-of-range input
        // instead of silently accepting a value the caller did not ask for.
        if (command.volume !== undefined && (command.volume < 0 || command.volume > 1)) {
          throw new PlayerApiError('INVALID_ARGUMENT', 'volume must be between 0 and 1.');
        }
        service.setVolume(command);
      }),

    subscribe: (input) => {
      assertActive();
      if (!capabilities.read) {
        throw new PlayerApiError('PERMISSION_DENIED', 'Player capability "read" is not granted.');
      }
      const listener = input?.listener;
      if (typeof listener !== 'function') {
        throw new PlayerApiError('INVALID_ARGUMENT', 'subscribe requires a listener function.');
      }
      const events = normalizeEvents(input.events);
      const subscription = service.subscribeEvents({
        events,
        listener: (event) => listener(freezeEvent(event)),
      });
      let closed = false;
      let release: (() => void) | undefined;
      const teardown = () => {
        if (closed) return;
        closed = true;
        subscription.unsubscribe();
      };
      const entry = {
        close: () => {
          if (closed) return;
          teardown();
          subscriptions.delete(entry);
          release?.();
        },
      };
      if (input.scope) {
        try {
          // The scope runs this when its plugin Fiber unloads; manual
          // unsubscribe runs it through `entry.close` instead.
          const disposer = input.scope.effect(() => teardown);
          if (typeof disposer === 'function') release = disposer as () => void;
        } catch (error) {
          // A scope that cannot register cleanup must not leave a live listener.
          teardown();
          throw error;
        }
      }
      subscriptions.add(entry);
      return {
        id: `player-event-subscription-${subscriptions.size}`,
        get closed() {
          return closed;
        },
        unsubscribe() {
          entry.close();
        },
      } satisfies Subscription<PlayerEvent>;
    },

    queue: {
      get: (input) =>
        guard('read', async () => freezeQueuePage(await service.queue.get(normalizePage(input)))),

      play: (input) =>
        guard('queueWrite', async () => {
          await service.queue.play({ trackId: assertQueueTrack(input?.trackId) });
        }),

      add: (input) =>
        guard('queueWrite', async () => {
          const trackIds = requireTrackIds(input?.trackIds).map(assertLibraryTrack);
          await service.queue.add({ trackIds, position: normalizePosition(input.position) });
        }),

      remove: (input) =>
        guard('queueWrite', async () => {
          const trackIds = requireTrackIds(input?.trackIds).map((id) => requireString(id, 'trackIds[]'));
          await service.queue.remove({ trackIds });
        }),

      move: (input) =>
        guard('queueWrite', async () => {
          const trackId = assertQueueTrack(input?.trackId);
          const toIndex = requireNonNegative(input?.toIndex, 'toIndex');
          await service.queue.move({ trackId, toIndex });
        }),

      clear: (input) =>
        guard('queueWrite', async () => {
          const keepCurrent = input?.keepCurrent;
          if (keepCurrent !== undefined && typeof keepCurrent !== 'boolean') {
            throw new PlayerApiError('INVALID_ARGUMENT', 'keepCurrent must be a boolean.');
          }
          await service.queue.clear(keepCurrent === undefined ? undefined : { keepCurrent });
        }),
    },
  };

  return {
    api,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of [...subscriptions]) entry.close();
      subscriptions.clear();
    },
  };
}

/**
 * Host surface needed to publish the player. Matches the subset of a Cordis
 * context this plugin already relies on, so a real `ctx` can be passed as-is.
 */
export type PlayerServiceHost = ServiceHost;

/**
 * Publish the API as the `player` service on the local-player Fiber.
 *
 * The service disappears (and dependent plugins unload) with that Fiber; the
 * API is invalidated first, so a stale reference cannot reach the old player.
 */
export function registerPlayerApi(host: PlayerServiceHost, service: PlayerApiService): void {
  registerService(host, PLAYER_SERVICE_NAME, service);
}

function normalizeEvents(events: readonly PlayerEventType[] | undefined) {
  if (events === undefined) return undefined;
  if (!Array.isArray(events)) {
    throw new PlayerApiError('INVALID_ARGUMENT', 'events must be an array of event types.');
  }
  for (const event of events) {
    if (typeof event !== 'string' || !EVENT_TYPES.has(event)) {
      throw new PlayerApiError('INVALID_ARGUMENT', `Unknown player event type: ${String(event)}.`);
    }
  }
  return [...events] as readonly PlayerEventType[];
}

function normalizePage(input?: { offset?: number; limit?: number }) {
  const page: { offset?: number; limit?: number } = {};
  if (input?.offset !== undefined) page.offset = requireNonNegative(input.offset, 'offset');
  if (input?.limit !== undefined) page.limit = requireNonNegative(input.limit, 'limit');
  return page;
}

function normalizePosition(position: QueuePosition | undefined): QueuePosition | undefined {
  if (position === undefined) return undefined;
  if (position.kind === 'end' || position.kind === 'next') return { kind: position.kind };
  if (position.kind === 'index') {
    return { kind: 'index', index: requireNonNegative(position.index, 'position.index') };
  }
  throw new PlayerApiError('INVALID_ARGUMENT', 'Unknown queue position kind.');
}

function normalizeVolume(input: VolumeCommand): VolumeCommand {
  if (!input || typeof input !== 'object') {
    throw new PlayerApiError('INVALID_ARGUMENT', 'setVolume requires { volume } or { muted }.');
  }
  const hasVolume = 'volume' in input && input.volume !== undefined;
  const hasMuted = 'muted' in input && input.muted !== undefined;
  if (hasVolume === hasMuted) {
    throw new PlayerApiError('INVALID_ARGUMENT', 'setVolume requires exactly one of volume or muted.');
  }
  if (hasVolume) return { volume: requireFinite(input.volume, 'volume') };
  if (typeof input.muted !== 'boolean') {
    throw new PlayerApiError('INVALID_ARGUMENT', 'muted must be a boolean.');
  }
  return { muted: input.muted };
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new PlayerApiError('INVALID_ARGUMENT', `${name} must be a non-empty string.`);
  }
  return value;
}

function requireFinite(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new PlayerApiError('INVALID_ARGUMENT', `${name} must be a finite number.`);
  }
  return value;
}

function requireNonNegative(value: unknown, name: string): number {
  const number = requireFinite(value, name);
  if (number < 0) {
    throw new PlayerApiError('INVALID_ARGUMENT', `${name} must not be negative.`);
  }
  return number;
}

function requireTrackIds(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new PlayerApiError('INVALID_ARGUMENT', 'trackIds must be a non-empty array.');
  }
  return value;
}

function freezeTrack(track: PlayerTrack | null): PlayerTrack | null {
  if (!track) return null;
  const copy: { -readonly [K in keyof PlayerTrack]: PlayerTrack[K] } = { ...track };
  if (copy.artwork) copy.artwork = Object.freeze({ ...copy.artwork });
  if (copy.source) copy.source = Object.freeze({ ...copy.source });
  return Object.freeze(copy);
}

function freezeProgress(progress: PlaybackProgress): PlaybackProgress {
  return Object.freeze({ ...progress });
}

function freezeSources(sources: PlayerTrackSources): PlayerTrackSources {
  return Object.freeze({
    audio: sources.audio ? Object.freeze({ ...sources.audio }) : null,
    lyricsSidecar: sources.lyricsSidecar ? Object.freeze({ ...sources.lyricsSidecar }) : null,
  });
}

function freezeClock(clock: PlaybackClock): PlaybackClock {
  return Object.freeze({ ...clock });
}

function freezeVolume(volume: VolumeState): VolumeState {
  return Object.freeze({ ...volume });
}

function freezeQueuePage(page: QueuePage): QueuePage {
  const items = Object.freeze(page.items.map((track) => freezeTrack(track)!));
  return Object.freeze({ revision: page.revision, total: page.total, items });
}

function freezeSnapshot(snapshot: PlayerSnapshot): PlayerSnapshot {
  return Object.freeze({
    sessionId: snapshot.sessionId,
    revision: snapshot.revision,
    state: snapshot.state,
    currentTrack: freezeTrack(snapshot.currentTrack),
    progress: freezeProgress(snapshot.progress),
    clock: freezeClock(snapshot.clock),
    volume: freezeVolume(snapshot.volume),
    queueRevision: snapshot.queueRevision,
    error: snapshot.error ? Object.freeze({ ...snapshot.error }) : null,
  });
}

function freezeEvent(event: PlayerEvent): PlayerEvent {
  const base = { sessionId: event.sessionId, sequence: event.sequence, emittedAt: event.emittedAt };
  switch (event.type) {
    case 'state.changed':
      return Object.freeze({ ...base, type: event.type, state: event.state });
    case 'track.changed':
      return Object.freeze({
        ...base,
        type: event.type,
        track: freezeTrack(event.track),
        queueRevision: event.queueRevision,
      });
    case 'progress':
      return Object.freeze({
        ...base,
        type: event.type,
        progress: freezeProgress(event.progress),
        clock: freezeClock(event.clock),
      });
    case 'volume.changed':
      return Object.freeze({ ...base, type: event.type, volume: freezeVolume(event.volume) });
    case 'queue.changed':
      return Object.freeze({ ...base, type: event.type, revision: event.revision });
    case 'ended':
      return Object.freeze({ ...base, type: event.type, track: freezeTrack(event.track)! });
    case 'error':
      return Object.freeze({ ...base, type: event.type, error: Object.freeze({ ...event.error }) });
  }
}
