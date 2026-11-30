import type { PlayerEffectScope, Subscription } from './common.ts';
import type { TrackSourceHandle } from './providers.ts';

export type PlaybackState =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'stopped'
  | 'error';

export interface ArtworkRef {
  /**
   * Opaque, session-scoped artwork handle. Stable for as long as the track
   * stays in the queue; it is never a URL, a blob URL or a filesystem path.
   * Resolving it to pixels belongs to a later artwork API.
   */
  id: string;
  mimeType: string;
}

export interface PlayerTrack {
  readonly id: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly duration: number;
  readonly trackNumber?: number;
  readonly discNumber?: number;
  readonly year?: number;
  readonly artwork?: ArtworkRef;
  /**
   * Handle to the audio source backing this track, for providers that need to
   * read bytes (metadata, embedded lyrics). It carries no path and no `File`.
   * A handle is valid while its track stays in the queue; `LibrarySourceApi`
   * rejects stale handles with `NOT_FOUND` after the track is removed.
   */
  readonly source?: TrackSourceHandle;
}

export interface VolumeState {
  readonly value: number;
  readonly muted: boolean;
}

export interface PlaybackProgress {
  readonly position: number;
  readonly duration: number;
}

/**
 * Position anchor for consumers that must extrapolate playback position, most
 * notably lyrics synchronisation.
 *
 * `positionSeconds` is the playback position **at** `anchorMonotonicMs`:
 *
 * ```ts
 * position = clock.positionSeconds
 *          + (monotonicNow() - clock.anchorMonotonicMs) / 1000 * clock.rate
 * ```
 *
 * Invariants:
 * - `anchorMonotonicMs` is a monotonic timestamp (`performance.now()` in the
 *   renderer), never a wall clock, so system time changes cannot rewind it.
 * - `rate` is `1` while playing and `0` otherwise; a paused clock therefore
 *   extrapolates to `positionSeconds` no matter how long the consumer waits.
 * - The anchor is moved on play, pause, stop, seek, track change and every
 *   authoritative engine position update, so a fresh `getClock()` call never
 *   disagrees with `getProgress()`.
 * - `sessionId` identifies the player session. It changes when the player is
 *   disposed or re-initialised after a host restart, **not** on track change.
 * - `trackId` identifies the track the position belongs to. Consumers that
 *   cache a clock must compare `sessionId` and `trackId` before extrapolating:
 *   a cached clock from another track or session must be discarded.
 */
export interface PlaybackClock {
  readonly sessionId: string;
  readonly trackId: string | null;
  readonly state: PlaybackState;
  readonly positionSeconds: number;
  readonly anchorMonotonicMs: number;
  readonly rate: number;
}

export interface PlayerError {
  readonly code: string;
  readonly message: string;
  readonly fatal: boolean;
}

export interface QueuePage {
  /** Queue revision the page was cut from; changes on every queue mutation. */
  readonly revision: number;
  /** Total queue length, independent of `offset`/`limit`. */
  readonly total: number;
  readonly items: readonly PlayerTrack[];
}

export interface PlayerSnapshot {
  readonly sessionId: string;
  readonly revision: number;
  readonly state: PlaybackState;
  readonly currentTrack: PlayerTrack | null;
  readonly progress: PlaybackProgress;
  readonly clock: PlaybackClock;
  readonly volume: VolumeState;
  readonly queueRevision: number;
  readonly error: PlayerError | null;
}

/**
 * Authorized read handles for one queue entry.
 *
 * Handles are issued by the player and can only be resolved against the
 * library the user imported; they never contain a path and cannot be turned
 * into one. `null` means the corresponding source does not exist (for example
 * a track without a same-directory `.lrc`).
 */
export interface PlayerTrackSources {
  readonly audio: TrackSourceHandle | null;
  readonly lyricsSidecar: TrackSourceHandle | null;
}

/**
 * One public player event.
 *
 * `sessionId` scopes `sequence`: a new session starts a new sequence. A
 * consumer that reconnects can detect a gap from `sequence` and resynchronise
 * with `getSnapshot()` instead of trusting a stale view.
 */
interface PlayerEventBase {
  readonly sessionId: string;
  readonly sequence: number;
  readonly emittedAt: number;
}

export type PlayerEvent =
  | (PlayerEventBase & {
      readonly type: 'state.changed';
      readonly state: PlaybackState;
    })
  | (PlayerEventBase & {
      readonly type: 'track.changed';
      readonly track: PlayerTrack | null;
      readonly queueRevision: number;
    })
  | (PlayerEventBase & {
      readonly type: 'progress';
      readonly progress: PlaybackProgress;
      readonly clock: PlaybackClock;
    })
  | (PlayerEventBase & {
      readonly type: 'volume.changed';
      readonly volume: VolumeState;
    })
  | (PlayerEventBase & {
      readonly type: 'queue.changed';
      readonly revision: number;
    })
  | (PlayerEventBase & {
      readonly type: 'ended';
      readonly track: PlayerTrack;
    })
  | (PlayerEventBase & {
      readonly type: 'error';
      readonly error: PlayerError;
    });

export type PlayerEventType = PlayerEvent['type'];

export type PlayerEventInput = PlayerEvent extends infer Event
  ? Event extends PlayerEvent
    ? Omit<Event, 'sessionId' | 'sequence' | 'emittedAt'>
    : never
  : never;

/**
 * Which parts of the player this service instance grants.
 *
 * These flags are declared by the providing plugin and enforced at the API
 * boundary: a disabled area rejects with `PERMISSION_DENIED` instead of
 * silently returning empty data. KEM client plugins are trusted code, so this
 * is a contract/consistency mechanism, **not** a security sandbox.
 */
export interface PlayerCapabilities {
  /** Read state, track, progress, volume and the queue. */
  readonly read: boolean;
  /** Transport control: play, pause, stop, next, previous, seek, volume. */
  readonly control: boolean;
  /** Queue mutation: play, add, remove, move, clear. */
  readonly queueWrite: boolean;
  /** High-resolution playback clock (`getClock`). */
  readonly clock: boolean;
}

export type QueuePosition =
  | { readonly kind: 'end' }
  | { readonly kind: 'next' }
  | { readonly kind: 'index'; readonly index: number };

export type VolumeCommand =
  | { readonly volume: number; readonly muted?: never }
  | { readonly muted: boolean; readonly volume?: never };

/**
 * Queue operations over the imported library order.
 *
 * Semantics shared by every method:
 * - `trackIds` refer to entries currently in the queue; an unknown id rejects
 *   with `NOT_FOUND` and leaves the queue untouched.
 * - `revision` in {@link QueuePage} and `queue.changed` follows every accepted
 *   mutation, never a rejected one.
 * - Removing or moving entries keeps the currently playing track selected by
 *   identity. Only removing the current track stops playback.
 */
export interface PlayerQueueApi {
  /** `offset`/`limit` are clamped to the queue; negative or non-finite input is rejected. */
  get(input?: {
    readonly offset?: number;
    readonly limit?: number;
  }): Promise<QueuePage>;

  /** Jump to an existing queue entry and start it. */
  play(input: { readonly trackId: string }): Promise<void>;

  /**
   * Duplicate existing entries into the queue. `position` defaults to the end;
   * `next` inserts right after the current entry.
   */
  add(input: {
    readonly trackIds: readonly string[];
    readonly position?: QueuePosition;
  }): Promise<void>;

  /** Idempotent: ids that are no longer queued are ignored. */
  remove(input: {
    readonly trackIds: readonly string[];
  }): Promise<void>;

  /** `toIndex` is clamped into the queue; the current track stays selected. */
  move(input: {
    readonly trackId: string;
    readonly toIndex: number;
  }): Promise<void>;

  /** `keepCurrent` retains only the playing entry without interrupting it. */
  clear(input?: {
    readonly keepCurrent?: boolean;
  }): Promise<void>;
}

export interface PlayerApi {
  readonly version: 1;

  getCapabilities(): Promise<PlayerCapabilities>;
  getSnapshot(): Promise<PlayerSnapshot>;
  getCurrentTrack(): Promise<PlayerTrack | null>;
  /** Look up any queued track by id; `null` when it is not in the queue. */
  getTrack(input: { readonly trackId: string }): Promise<PlayerTrack | null>;
  /** Authorized source handles for a queued track; rejects `NOT_FOUND` if unknown. */
  getTrackSources(input: { readonly trackId: string }): Promise<PlayerTrackSources>;
  getPlaybackState(): Promise<PlaybackState>;
  getProgress(): Promise<PlaybackProgress>;
  /** Position anchor for extrapolation; see {@link PlaybackClock}. */
  getClock(): Promise<PlaybackClock>;
  getVolume(): Promise<VolumeState>;

  /** Start or resume. With `trackId` the matching queue entry becomes current. */
  play(input?: { readonly trackId?: string }): Promise<void>;
  pause(): Promise<void>;
  /** Stop playback and reset the position, keeping the current track selected. */
  stop(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  /** Seek inside the current track; the resulting position is clamped to it. */
  seek(input: { readonly seconds: number }): Promise<PlaybackProgress>;
  setVolume(input: VolumeCommand): Promise<void>;

  /**
   * Subscribe to public player events.
   *
   * - Omitting `events` subscribes to every {@link PlayerEventType}.
   * - `sequence` increases per emitted event inside one `sessionId`; every
   *   event is delivered in the order the player state changed.
   * - `unsubscribe()` is idempotent and stops delivery immediately.
   * - With `scope` the subscription is released automatically when that
   *   plugin Fiber unloads; without it the caller owns the subscription and
   *   it is still released when the player service unloads.
   */
  subscribe(input: {
    readonly events?: readonly PlayerEventType[];
    readonly listener: (event: PlayerEvent) => void;
    readonly scope?: PlayerEffectScope;
  }): Subscription<PlayerEvent>;

  readonly queue: PlayerQueueApi;
}
