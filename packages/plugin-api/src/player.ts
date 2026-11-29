import type { Subscription } from './common.ts';

export type PlaybackState =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'stopped'
  | 'error';

export interface ArtworkRef {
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
}

export interface VolumeState {
  readonly value: number;
  readonly muted: boolean;
}

export interface PlaybackProgress {
  readonly position: number;
  readonly duration: number;
}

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
  readonly revision: number;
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

export interface PlayerCapabilities {
  readonly read: boolean;
  readonly control: boolean;
  readonly queueWrite: boolean;
  readonly clock: boolean;
}

export type QueuePosition =
  | { readonly kind: 'end' }
  | { readonly kind: 'next' }
  | { readonly kind: 'index'; readonly index: number };

export type VolumeCommand =
  | { readonly volume: number; readonly muted?: never }
  | { readonly muted: boolean; readonly volume?: never };

export interface PlayerQueueApi {
  get(input?: {
    readonly offset?: number;
    readonly limit?: number;
  }): Promise<QueuePage>;

  play(input: { readonly trackId: string }): Promise<void>;

  add(input: {
    readonly trackIds: readonly string[];
    readonly position?: QueuePosition;
  }): Promise<void>;

  remove(input: {
    readonly trackIds: readonly string[];
  }): Promise<void>;

  move(input: {
    readonly trackId: string;
    readonly toIndex: number;
  }): Promise<void>;

  clear(input?: {
    readonly keepCurrent?: boolean;
  }): Promise<void>;
}

export interface PlayerApi {
  readonly version: 1;

  getCapabilities(): Promise<PlayerCapabilities>;
  getSnapshot(): Promise<PlayerSnapshot>;
  getCurrentTrack(): Promise<PlayerTrack | null>;
  getPlaybackState(): Promise<PlaybackState>;
  getProgress(): Promise<PlaybackProgress>;
  getClock(): Promise<PlaybackClock>;
  getVolume(): Promise<VolumeState>;

  play(input?: { readonly trackId?: string }): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  seek(input: { readonly seconds: number }): Promise<PlaybackProgress>;
  setVolume(input: VolumeCommand): Promise<void>;

  subscribe(input: {
    readonly events?: readonly PlayerEventType[];
    readonly listener: (event: PlayerEvent) => void;
  }): Subscription<PlayerEvent>;

  readonly queue: PlayerQueueApi;
}
