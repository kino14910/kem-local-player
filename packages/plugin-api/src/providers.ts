import type { JsonValue, PlayerEffectScope, Subscription } from './common.ts';
import type {
  ArtworkRef,
  PlayerTrack,
} from './player.ts';

/**
 * Opaque, authorized reference to one file in the imported library.
 *
 * `id` is issued by the player (`audio:<trackId>` / `lyrics-sidecar:<trackId>`)
 * and is resolved against the current queue. It is not a file name, a relative
 * path or a URL: fabricating another id can only address a track the user
 * already imported, never an arbitrary file on disk.
 */
export interface TrackSourceHandle {
  readonly id: string;
  readonly kind: 'audio' | 'lyrics-sidecar';
}

/** A reader owns a snapshot of one source; `close()` releases it. */
export interface TrackSourceReader {
  /** Total byte length of the source. Rejects after `close()`. */
  size(): Promise<number>;
  /**
   * Read `length` bytes at `offset`, clamped to the end of the file.
   * The returned array may be shorter than requested at EOF.
   */
  read(offset: number, length: number): Promise<Uint8Array>;
  /** Idempotent. Further reads reject and the underlying blob is released. */
  close(): void;
}

export interface LibrarySourceApi {
  /**
   * Open an authorized source. Unknown, stale or malformed handles reject
   * with `NOT_FOUND` / `INVALID_ARGUMENT`.
   *
   * With `scope` the reader is closed when that plugin Fiber unloads;
   * otherwise the caller owns `close()` and the player closes any reader left
   * open when it unloads.
   */
  open(
    handle: TrackSourceHandle,
    options?: { readonly scope?: PlayerEffectScope },
  ): Promise<TrackSourceReader>;
}

export interface LyricWord {
  /** Word start, seconds from the beginning of the track. */
  readonly at: number;
  /** Word end, seconds; never smaller than `at`. */
  readonly end: number;
  readonly text: string;
}

export interface LyricLine {
  /** Line start in seconds; for untimed lyrics every line is `0`. */
  readonly at: number;
  /** Optional line end in seconds; must not exceed the next line's `at`. */
  readonly end?: number;
  readonly text: string;
  /** Per-word timings for enhanced LRC / SYLT; ordered and inside the line. */
  readonly words?: readonly LyricWord[];
}

/**
 * Format-neutral lyrics for one track. All times are **seconds**.
 *
 * `timed` distinguishes synchronized lyrics (LRC with timestamps, SYLT) from
 * plain text (USLT): never infer it from `lines[0].at`.
 */
export interface LyricsDocument {
  readonly version: 1;
  /** `true` = lines carry a timeline; `false` = plain text, all `at` are 0. */
  readonly timed: boolean;
  readonly lines: readonly LyricLine[];
  /** Global shift applied by consumers: `displayTime = line.at + offsetSeconds`. */
  readonly offsetSeconds: number;
  readonly language?: string;
  /** Provider id that produced the document; stamped by the service if absent. */
  readonly sourceId?: string;
}

/**
 * One lyrics source. Providers live in their own plugin and are queried in
 * `priority` order (higher first, then registration order).
 */
export interface LyricsProvider {
  /** Stable unique id, e.g. `local-lyrics.lrc-sidecar`. */
  readonly id: string;
  /** Higher wins; equal priorities keep registration order. */
  readonly priority: number;
  /** Per-query timeout in milliseconds; defaults to the service limit. */
  readonly timeoutMs?: number;
  get(input: {
    readonly track: PlayerTrack;
    /** Audio source, when the track exposes readable bytes. */
    readonly source?: TrackSourceHandle;
    /** Same-directory `.lrc`, when the library found one. */
    readonly lyricsSource?: TrackSourceHandle;
  }): Promise<LyricsDocument | null>;
}

export interface LyricsService {
  /**
   * Register a provider. Rejects duplicate ids. With `scope` the provider is
   * unregistered when that plugin Fiber unloads.
   */
  register(
    provider: LyricsProvider,
    options?: { readonly scope?: PlayerEffectScope },
  ): () => void;

  /**
   * Resolve lyrics for a queued track through the registered providers.
   * Returns `null` when no provider has an answer; rejects `NOT_FOUND` when
   * the track is not in the queue.
   */
  getForTrack(input: {
    readonly trackId: string;
  }): Promise<LyricsDocument | null>;
}

export interface TrackMetadataPatch {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly duration?: number;
  readonly trackNumber?: number;
  readonly discNumber?: number;
  readonly year?: number;
  readonly artwork?: ArtworkRef;
}

export interface MetadataProvider {
  readonly id: string;
  readonly priority: number;
  resolve(input: {
    readonly track: PlayerTrack;
    readonly source: TrackSourceHandle;
  }): Promise<TrackMetadataPatch | null>;
}

export interface MetadataService {
  register(provider: MetadataProvider): () => void;
  get(input: {
    readonly trackId: string;
  }): Promise<TrackMetadataPatch>;
}

export interface DesktopLyricsModel {
  readonly sessionId: string;
  readonly track: PlayerTrack | null;
  readonly state: import('./player.ts').PlaybackState;
  readonly position: number;
  readonly duration: number;
  readonly document: LyricsDocument | null;
  readonly activeLineIndex: number;
}

export interface DesktopLyricsApi {
  open(input: { readonly id: string }): Promise<string>;
  render(scope: string, model: DesktopLyricsModel): Promise<void>;
  close(scope: string): Promise<void>;
}

export interface PluginManifestExtensions {
  requires?: readonly {
    id: string;
    version: string;
    optional?: boolean;
  }[];
  capabilities?: readonly string[];
  settingsVersion?: number;
  contributions?: {
    settings?: readonly import('./settings.ts').SettingDescriptor[];
    desktopLyrics?: {
      id: string;
      title?: string;
    };
  };
}

export type SettingsSubscription = Subscription<
  Readonly<Record<string, JsonValue>>
>;
