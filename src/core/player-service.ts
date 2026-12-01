import { parseBlob, selectCover } from 'music-metadata';
import { WebAudioEngine } from '../audio/engine.ts';
import type { AudioEngine } from '../audio/types.ts';
import { findSidecar, indexSidecars } from './sidecar.ts';
import type {
  PlayerCapabilities,
  PlayerEvent,
  PlayerEventInput,
  PlayerEventType,
  PlayerSnapshot,
  PlayerTrack,
  PlayerTrackSources,
  PlaybackClock,
  PlaybackProgress,
  PlaybackState,
  QueuePage,
  QueuePosition,
  Subscription,
  VolumeCommand,
  VolumeState,
} from '@kem/plugin-api';

export interface Track {
  id: string;
  name: string;
  title: string;
  artist: string;
  album: string;
  cover?: string;
  coverMimeType?: string;
  duration: number;
  url: string;
  /** Directory that produced this track. */
  directoryId: string;
  /** Path relative to the selected directory, e.g. `Album/01.flac`. */
  relativePath: string;
  sizeBytes: number;
  mtimeMs: number;
  /**
   * Original file handle. Internal only: it backs authorized
   * `LibrarySourceApi` reads and is never exposed through the public API.
   */
  file?: File;
  /** Same-directory `.lrc` discovered at import time, if any. */
  sidecar?: TrackSidecar;
}

export interface TrackSidecar {
  file: File;
  name: string;
}

/**
 * One play-queue slot. Queue entries have their own identity so the same
 * library track can appear more than once without losing the selected slot.
 */
export interface QueueEntry {
  id: string;
  track: Track;
}

export type MusicDirectoryStatus = 'importing' | 'ready' | 'empty' | 'error';

export interface MusicDirectoryProgress {
  processed: number;
  total: number;
}

/**
 * A directory the user granted through the KEM directory picker. The renderer
 * only receives `File` objects, so `path` is the relative root name rather than
 * an absolute filesystem path.
 */
export interface MusicDirectory {
  id: string;
  name: string;
  path: string;
  /** Normalized identity used to detect the same directory being added twice. */
  pathKey: string;
  /** Fingerprint of file paths, sizes and mtimes at import time. */
  signature: string;
  trackCount: number;
  status: MusicDirectoryStatus;
  progress?: MusicDirectoryProgress;
  error?: string;
  warningCount: number;
  addedAt: number;
  updatedAt: number;
}

export type DirectoryImportStatus =
  | 'added'
  | 'refreshed'
  | 'duplicate'
  | 'empty'
  | 'cancelled'
  | 'error';

export interface DirectoryImportResult {
  status: DirectoryImportStatus;
  directoryId: string;
  name: string;
  path: string;
  trackCount: number;
  added: number;
  removed: number;
  warningCount: number;
  message: string;
}

export interface PlayerState {
  /** The local library, in library order. Queue edits never mutate this. */
  tracks: Track[];
  /** The independent play queue, in playback order. */
  queue: QueueEntry[];
  musicDirectories: MusicDirectory[];
  /** Index into `queue`; -1 when nothing is selected. */
  current: number;
  playing: boolean;
  status: PlaybackState;
  duration: number;
  position: number;
  volume: number;
  muted: boolean;
  lastVolume: number;
  fadeEnabled: boolean;
  /** Mirrors the KEM `local-player.autoPlayOnImport` configuration entry. */
  autoPlayOnImport: boolean;
  queueRevision: number;
  revision: number;
  error: { code: string; message: string; fatal: boolean } | null;
}

export interface PlayerServiceOptions {
  createAudioEngine?: () => AudioEngine;
  createId?: () => string;
  now?: () => number;
}

interface EventListenerEntry {
  events?: readonly PlayerEventType[];
  listener: (event: PlayerEvent) => void;
}

let fallbackId = 0;

function defaultCreateId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  fallbackId += 1;
  return `id-${Date.now()}-${fallbackId}`;
}

function initialState(): PlayerState {
  return {
    tracks: [],
    queue: [],
    musicDirectories: [],
    current: -1,
    playing: false,
    status: 'idle',
    duration: 0,
    position: 0,
    volume: 0.8,
    muted: false,
    lastVolume: 0.8,
    fadeEnabled: true,
    autoPlayOnImport: false,
    queueRevision: 0,
    revision: 0,
    error: null,
  };
}

export class PlayerService {
  private state: PlayerState;
  private sessionId: string;
  private readonly createAudioEngine: () => AudioEngine;
  private readonly createId: () => string;
  private readonly now: () => number;
  private engine?: AudioEngine;
  private unsubscribeEngine?: () => void;
  private lastEngineSnapshot: ReturnType<AudioEngine['getSnapshot']> | undefined;
  private hostBoot?: string;
  private playbackRevision = 0;
  private queueEntrySequence = 0;
  private importRevision = 0;
  private readonly activeImports = new Set<Promise<DirectoryImportResult[]>>();
  private wantsPlayback = false;
  private resetting = false;
  private clockAnchor = 0;
  private eventSequence = 0;
  private readonly stateListeners = new Set<(state: PlayerState) => void>();
  private readonly eventListeners = new Set<EventListenerEntry>();

  constructor(options: PlayerServiceOptions = {}) {
    this.createAudioEngine = options.createAudioEngine ?? (() => new WebAudioEngine());
    this.createId = options.createId ?? defaultCreateId;
    this.now =
      options.now ??
      (() => (typeof performance === 'undefined' ? Date.now() : performance.now()));
    this.sessionId = this.createId();
    this.state = initialState();
    this.clockAnchor = this.now();
  }

  getState(): Readonly<PlayerState> {
    return this.state;
  }

  setState(next: PlayerState) {
    // Host hydration supplies the library, not a play queue. Seed the queue
    // from that library so `current` keeps its usual "first import" meaning.
    // Callers that pass an explicit queue keep it verbatim.
    const tracksChanged = next.tracks !== this.state.tracks;
    const queueProvided = !!next.queue && next.queue !== this.state.queue;
    const queue = queueProvided
      ? next.queue!
      : tracksChanged
        ? this.createQueueEntries(next.tracks)
        : this.state.queue;
    const current =
      queueProvided || !tracksChanged
        ? next.current
        : Math.min(Math.max(next.current, -1), queue.length - 1);
    this.state = {
      ...this.state,
      ...next,
      queue,
      current,
      queueRevision:
        tracksChanged && !queueProvided ? this.state.queueRevision + 1 : next.queueRevision,
      revision: this.state.revision + 1,
    };
    this.clockAnchor = this.now();
    this.notifyState();
  }

  subscribe(listener: (state: PlayerState) => void) {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  getCapabilities(): PlayerCapabilities {
    return {
      read: true,
      control: true,
      queueWrite: true,
      clock: true,
    };
  }

  getCurrentTrack(): PlayerTrack | null {
    const track = this.state.queue[this.state.current]?.track;
    return track ? this.toPublicTrack(track) : null;
  }

  getPlaybackState(): PlaybackState {
    return this.state.status;
  }

  getClock(): PlaybackClock {
    const now = this.now();
    const playing = this.state.status === 'playing';
    const rate = playing ? 1 : 0;
    const elapsed = playing ? Math.max(0, (now - this.clockAnchor) / 1000) : 0;
    const track = this.state.queue[this.state.current]?.track;
    return {
      sessionId: this.sessionId,
      trackId: track?.id ?? null,
      state: this.state.status,
      positionSeconds: this.clampPosition(this.state.position + elapsed * rate),
      anchorMonotonicMs: now,
      rate,
    };
  }

  getProgress(): PlaybackProgress {
    return this.getProgressFrom(this.getClock());
  }

  private getProgressFrom(clock: PlaybackClock): PlaybackProgress {
    return {
      position: clock.positionSeconds,
      duration: this.state.duration,
    };
  }

  getVolume(): VolumeState {
    return {
      value: this.state.volume,
      muted: this.state.muted,
    };
  }

  /** Public projection of any queued track, by id. */
  getPublicTrack(trackId: string): PlayerTrack | null {
    const track = this.state.tracks.find((entry) => entry.id === trackId);
    return track ? this.toPublicTrack(track) : null;
  }

  /**
   * Authorized read handles for a queued track. Empty handles mean the source
   * does not exist; the caller decides whether that is an error.
   */
  getTrackSources(trackId: string): PlayerTrackSources {
    const track = this.state.tracks.find((entry) => entry.id === trackId);
    if (!track) return { audio: null, lyricsSidecar: null };
    return {
      audio: track.file ? { id: `audio:${track.id}`, kind: 'audio' } : null,
      lyricsSidecar: track.sidecar
        ? { id: `lyrics-sidecar:${track.id}`, kind: 'lyrics-sidecar' }
        : null,
    };
  }

  /** Bytes behind a handle; `null` when the track or that source is gone. */
  resolveSourceBlob(trackId: string, kind: 'audio' | 'lyrics-sidecar'): Blob | null {
    const track = this.state.tracks.find((entry) => entry.id === trackId);
    if (!track) return null;
    return kind === 'audio' ? track.file ?? null : track.sidecar?.file ?? null;
  }

  getSnapshot(): PlayerSnapshot {
    const clock = this.getClock();
    return {
      sessionId: this.sessionId,
      revision: this.state.revision,
      state: this.state.status,
      currentTrack: this.getCurrentTrack(),
      progress: this.getProgressFrom(clock),
      clock,
      volume: this.getVolume(),
      queueRevision: this.state.queueRevision,
      error: this.toPublicError(this.state.error),
    };
  }

  subscribeEvents(input: {
    events?: readonly PlayerEventType[];
    listener: (event: PlayerEvent) => void;
  }): Subscription<PlayerEvent> {
    const entry: EventListenerEntry = {
      events: input.events ? [...input.events] : undefined,
      listener: input.listener,
    };
    this.eventListeners.add(entry);
    let closed = false;
    return {
      id: this.createId(),
      get closed() {
        return closed;
      },
      unsubscribe: () => {
        if (closed) return;
        closed = true;
        this.eventListeners.delete(entry);
      },
    };
  }

  readonly queue = {
    get: async (input?: { offset?: number; limit?: number }): Promise<QueuePage> => {
      const offset = Math.max(0, Math.trunc(input?.offset ?? 0));
      const limit = Math.max(0, Math.trunc(input?.limit ?? this.state.queue.length));
      return {
        revision: this.state.queueRevision,
        total: this.state.queue.length,
        items: this.state.queue
          .slice(offset, offset + limit)
          .map((entry) => this.toPublicTrack(entry.track)),
      };
    },

    play: async (input: { trackId: string }): Promise<void> => {
      const index = this.state.queue.findIndex((entry) => entry.track.id === input.trackId);
      if (index >= 0) await this.playQueueAt(index);
    },

    /** Play one queue slot. Unlike `playAt`, this never replaces the queue. */
    playIndex: async (index: number): Promise<void> => {
      await this.playQueueAt(index);
    },

    add: async (input: {
      trackIds: readonly string[];
      position?: QueuePosition;
    }): Promise<void> => {
      const byId = new Map(this.state.tracks.map((track) => [track.id, track]));
      const additions = input.trackIds
        .map((id) => byId.get(id))
        .filter((track): track is Track => !!track);
      if (!additions.length) return;

      const position = input.position ?? { kind: 'end' };
      let insertAt = this.state.queue.length;
      if (position.kind === 'next') insertAt = this.state.current + 1;
      if (position.kind === 'index') {
        insertAt = Math.max(0, Math.min(this.state.queue.length, Math.trunc(position.index)));
      }
      const selected = this.state.queue[this.state.current];
      const nextQueue = [...this.state.queue];
      nextQueue.splice(insertAt, 0, ...this.createQueueEntries(additions));
      const current = selected ? nextQueue.indexOf(selected) : -1;
      this.commitQueue(nextQueue, current);
    },

    remove: async (input: { trackIds: readonly string[] }): Promise<void> => {
      const removed = new Set(input.trackIds);
      const nextQueue = this.state.queue.filter((entry) => !removed.has(entry.track.id));
      this.applyQueueRemoval(nextQueue);
    },

    /** Remove one queue slot, including a selected duplicate. */
    removeAt: async (index: number): Promise<void> => {
      if (!Number.isInteger(index) || index < 0 || index >= this.state.queue.length) return;
      this.applyQueueRemoval(this.state.queue.filter((_, position) => position !== index));
    },

    move: async (input: { trackId: string; toIndex: number }): Promise<void> => {
      const from = this.state.queue.findIndex((entry) => entry.track.id === input.trackId);
      if (from >= 0) this.moveQueueSlot(from, input.toIndex);
    },

    /** Reorder one queue slot without touching the library. */
    moveByIndex: async (from: number, to: number): Promise<void> => {
      if (!Number.isInteger(from)) return;
      this.moveQueueSlot(from, to);
    },

    clear: async (input?: { keepCurrent?: boolean }): Promise<void> => {
      const current = this.state.queue[this.state.current];
      if (input?.keepCurrent && current) {
        this.commitQueue([current], 0);
        return;
      }
      this.playbackRevision += 1;
      this.wantsPlayback = false;
      this.stopMedia();
      this.commitQueue([], -1, {
        playing: false,
        status: 'idle',
        position: 0,
        duration: 0,
        error: null,
      });
      this.emit({ type: 'track.changed', track: null, queueRevision: this.state.queueRevision });
      this.emit({ type: 'state.changed', state: 'idle' });
    },
  };

  /** Legacy alias for {@link addMusicDirectory}; autoplay follows the KEM setting. */
  async selectFolder(files: FileList | File[]) {
    await this.addMusicDirectory(files);
  }

  /**
   * Imports every directory contained in `files`. Duplicate selections are
   * detected by root name plus a content fingerprint; re-selecting a directory
   * whose contents changed refreshes its tracks in place instead of duplicating
   * them. Nothing here touches the filesystem beyond reading the picked files.
   *
   * Importing only fills the library; whether playback starts afterwards is
   * decided by the user's `local-player.autoPlayOnImport` setting.
   */
  addMusicDirectory(files: FileList | File[]): Promise<DirectoryImportResult[]> {
    const revision = this.importRevision;
    const { promise, resolve, reject } = Promise.withResolvers<DirectoryImportResult[]>();
    this.activeImports.add(promise);
    const release = () => this.activeImports.delete(promise);
    void promise.then(release, release);
    void this.importDirectories(files, revision).then(resolve, reject);
    return promise;
  }

  private async importDirectories(files: FileList | File[], revision: number): Promise<DirectoryImportResult[]> {
    const entries = collectDirectoryEntries(files);
    if (!entries.length) {
      return [
        {
          status: 'empty',
          directoryId: '',
          name: '',
          path: '',
          trackCount: 0,
          added: 0,
          removed: 0,
          warningCount: 0,
          message: '没有读取到文件，目录可能为空或没有访问权限。',
        },
      ];
    }

    const results: DirectoryImportResult[] = [];
    for (const group of groupDirectoryEntries(entries)) {
      if (revision !== this.importRevision) break;
      results.push(await this.importDirectory(group, revision));
    }
    return results;
  }

  /**
   * Removes tracks whose files are already in the OS trash. Playback, the
   * album queue and Blob URLs are updated by `commitTrackChange`; directory
   * counts stay consistent with the visible library.
   */
  async removeTracks(trackIds: readonly string[]): Promise<number> {
    const removedIds = new Set(trackIds);
    const removed = this.state.tracks.filter((track) => removedIds.has(track.id));
    if (!removed.length) return 0;

    const counts = new Map<string, number>();
    for (const track of removed) {
      counts.set(track.directoryId, (counts.get(track.directoryId) ?? 0) + 1);
    }
    const musicDirectories = this.state.musicDirectories.map((directory) => {
      const count = counts.get(directory.id);
      if (!count) return directory;
      const trackCount = Math.max(0, directory.trackCount - count);
      return {
        ...directory,
        trackCount,
        status: trackCount === 0 && directory.status === 'ready' ? 'empty' : directory.status,
        updatedAt: Date.now(),
      };
    });

    this.commitTrackChange(
      this.state.tracks.filter((track) => !removedIds.has(track.id)),
      removed,
      { musicDirectories },
    );
    return removed.length;
  }

  /** Removes a directory and its tracks from the library only; files stay on disk. */
  async removeMusicDirectory(id: string): Promise<void> {
    const directory = this.state.musicDirectories.find((entry) => entry.id === id);
    if (!directory) return;
    const removed = this.state.tracks.filter((track) => track.directoryId === id);
    this.commitTrackChange(
      this.state.tracks.filter((track) => track.directoryId !== id),
      removed,
      { musicDirectories: this.state.musicDirectories.filter((entry) => entry.id !== id) },
    );
  }

  private async importDirectory(entries: DirectoryEntry[], revision: number): Promise<DirectoryImportResult> {
    const { rootName, rootKey } = entries[0];
    const signature = directorySignature(entries);
    const existing = this.state.musicDirectories.find((entry) => entry.pathKey === rootKey);
    const now = Date.now();

    if (existing?.status === 'importing') {
      return {
        status: 'duplicate',
        directoryId: existing.id,
        name: existing.name,
        path: existing.path,
        trackCount: existing.trackCount,
        added: 0,
        removed: 0,
        warningCount: existing.warningCount,
        message: `「${existing.name}」正在导入，请稍候。`,
      };
    }

    if (existing && existing.signature === signature && existing.status !== 'error') {
      return {
        status: 'duplicate',
        directoryId: existing.id,
        name: existing.name,
        path: existing.path,
        trackCount: existing.trackCount,
        added: 0,
        removed: 0,
        warningCount: existing.warningCount,
        message: `「${existing.name}」已在音乐库中。`,
      };
    }

    const audioEntries = entries
      .filter((entry) => AUDIO_FILE.test(entry.file.name))
      .sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    const directoryId = existing?.id ?? this.createId();
    const directory: MusicDirectory = {
      id: directoryId,
      name: rootName,
      path: rootName,
      pathKey: rootKey,
      signature,
      trackCount: existing?.trackCount ?? 0,
      status: 'importing',
      progress: { processed: 0, total: audioEntries.length },
      warningCount: 0,
      addedAt: existing?.addedAt ?? now,
      updatedAt: now,
    };
    this.commit({ musicDirectories: replaceDirectory(this.state.musicDirectories, directory) });

    if (!audioEntries.length) {
      const removed = this.state.tracks.filter((track) => track.directoryId === directoryId);
      this.commitTrackChange(
        this.state.tracks.filter((track) => track.directoryId !== directoryId),
        removed,
        {
          musicDirectories: replaceDirectory(this.state.musicDirectories, {
            ...directory,
            trackCount: 0,
            status: 'empty',
            progress: undefined,
            updatedAt: Date.now(),
          }),
        },
      );
      return {
        status: 'empty',
        directoryId,
        name: rootName,
        path: rootName,
        trackCount: 0,
        added: 0,
        removed: removed.length,
        warningCount: 0,
        message: `「${rootName}」中没有受支持的音频文件。`,
      };
    }

    const reusable = new Map<string, Track>();
    if (existing) {
      for (const track of this.state.tracks) {
        if (track.directoryId === directoryId) reusable.set(track.relativePath, track);
      }
    }

    const isCurrent = () => revision === this.importRevision &&
      this.state.musicDirectories.some((entry) => entry.id === directoryId);
    const cancelled = (): DirectoryImportResult => ({
      status: 'cancelled',
      directoryId,
      name: rootName,
      path: rootName,
      trackCount: 0,
      added: 0,
      removed: 0,
      warningCount: 0,
      message: `「${rootName}」的导入已取消。`,
    });
    const imported: Track[] = [];
    const fresh: Track[] = [];
    let warningCount = 0;

    try {
      for (let offset = 0; offset < audioEntries.length; offset += IMPORT_CHUNK_SIZE) {
        if (!isCurrent()) break;
        const chunk = audioEntries.slice(offset, offset + IMPORT_CHUNK_SIZE);
        const batch = await Promise.allSettled(
          chunk.map(async (entry) => {
            const previous = reusable.get(entry.relativePath);
            if (
              previous &&
              previous.sizeBytes === entry.file.size &&
              previous.mtimeMs === entry.file.lastModified
            ) {
              return { track: previous, reused: true, warning: undefined };
            }
            const created = await this.createTrack(entry.file, entry.relativePath, directoryId);
            return { ...created, reused: false };
          }),
        );
        for (const result of batch) {
          if (result.status === 'rejected') continue;
          const item = result.value;
          imported.push(item.track);
          if (item.reused) continue;
          fresh.push(item.track);
          if (item.warning) warningCount += 1;
        }
        if (!isCurrent()) break;
        const failure = batch.find((result) => result.status === 'rejected');
        if (failure) throw failure.reason;
        this.commit({
          musicDirectories: replaceDirectory(this.state.musicDirectories, {
            ...directory,
            progress: { processed: imported.length, total: audioEntries.length },
            warningCount,
          }),
        });
      }
    } catch (error) {
      this.revokeTracks(fresh);
      if (!isCurrent()) return cancelled();
      const message = describeError(error);
      this.commit({
        musicDirectories: replaceDirectory(this.state.musicDirectories, {
          ...directory,
          trackCount: existing?.trackCount ?? 0,
          status: 'error',
          progress: undefined,
          error: message,
          updatedAt: Date.now(),
        }),
      });
      return {
        status: 'error',
        directoryId,
        name: rootName,
        path: rootName,
        trackCount: existing?.trackCount ?? 0,
        added: 0,
        removed: 0,
        warningCount: 0,
        message: `无法读取「${rootName}」：${message}`,
      };
    }

    if (!isCurrent()) {
      this.revokeTracks(fresh);
      return cancelled();
    }

    // Pair every imported track with a same-directory `.lrc`. Discovery is
    // exact-name based and re-runs on refresh, so a sidecar added later is
    // picked up without disturbing playback identity.
    const sidecars = indexSidecars(entries);
    for (const track of imported) {
      const sidecar = findSidecar(sidecars, track.relativePath);
      track.sidecar = sidecar ? { file: sidecar.file, name: sidecar.name } : undefined;
    }

    const importedIds = new Set(imported.map((track) => track.id));
    const removed = existing
      ? this.state.tracks.filter(
          (track) => track.directoryId === directoryId && !importedIds.has(track.id),
        )
      : [];
    const kept = this.state.tracks.filter((track) => track.directoryId !== directoryId);
    const firstIndex = this.state.tracks.findIndex((track) => track.directoryId === directoryId);
    const insertAt = firstIndex < 0 ? kept.length : Math.min(firstIndex, kept.length);
    const nextTracks = [...kept.slice(0, insertAt), ...imported, ...kept.slice(insertAt)];
    const previousPaths = new Set(reusable.keys());
    const added = imported.filter((track) => !previousPaths.has(track.relativePath)).length;

    this.commitTrackChange(nextTracks, removed, {
      musicDirectories: replaceDirectory(this.state.musicDirectories, {
        ...directory,
        trackCount: imported.length,
        status: 'ready',
        progress: undefined,
        error: undefined,
        warningCount,
        updatedAt: Date.now(),
      }),
    });

    if (imported.length) await this.autoPlayImport(imported[0].id);

    const detail = existing
      ? added || removed.length
        ? `新增 ${added} 首，移除 ${removed.length} 首，现共 ${imported.length} 首。`
        : `已重新扫描，共 ${imported.length} 首。`
      : `已添加 ${added} 首。`;
    return {
      status: existing ? 'refreshed' : 'added',
      directoryId,
      name: rootName,
      path: rootName,
      trackCount: imported.length,
      added,
      removed: removed.length,
      warningCount,
      message: `${existing ? '已更新' : '已添加'}「${rootName}」：${detail}${
        warningCount ? ` ${warningCount} 个文件读取异常，已按文件名回退。` : ''
      }`,
    };
  }

  private async createTrack(
    file: File,
    relativePath: string,
    directoryId: string,
  ): Promise<{ track: Track; warning?: string }> {
    let warning: string | undefined;
    const metadata = await parseBlob(file, { duration: true }).catch((error: unknown) => {
      warning = describeError(error);
      return undefined;
    });
    const parsedDuration = metadata?.format.duration;
    const picture = selectCover(
      metadata?.common.picture?.filter((entry) => /^image\//i.test(entry.format)),
    );
    const id = this.createId();
    const url = URL.createObjectURL(file);
    let cover: string | undefined;
    try {
      if (picture?.data.byteLength) {
        cover = URL.createObjectURL(new Blob([new Uint8Array(picture.data)], { type: picture.format }));
      }
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
    return {
      track: {
        id,
        name: file.name,
        title:
          metadata?.common.title?.trim() ||
          file.name.replace(/\.[^.]+$/, '') ||
          file.name,
        artist:
          metadata?.common.artist?.trim() ||
          metadata?.common.artists?.map((value) => value.trim()).filter(Boolean).join('、') ||
          '未知歌手',
        album: metadata?.common.album?.trim() || '',
        cover,
        coverMimeType: picture?.format,
        duration:
          typeof parsedDuration === 'number' && Number.isFinite(parsedDuration)
            ? parsedDuration
            : 0,
        url,
        directoryId,
        relativePath,
        sizeBytes: file.size,
        mtimeMs: file.lastModified,
        file,
      } satisfies Track,
      warning,
    };
  }

  /**
   * Starts the freshly imported batch, and only when the user asked for it.
   *
   * Autoplay is opt-in through `local-player.autoPlayOnImport` and requires an
   * idle player. Anything the user already owns — playing, loading, buffering,
   * paused, stopped or failed playback — is left untouched, so an import never
   * restarts a parked track and a replayed import event cannot stack a second
   * start (the first start moves the state out of `idle`).
   */
  private async autoPlayImport(trackId: string) {
    if (!this.state.autoPlayOnImport) return;
    if (this.state.status !== 'idle') return;
    const index = this.state.tracks.findIndex((track) => track.id === trackId);
    if (index < 0) return;
    await this.playAt(index);
  }

  /**
   * Library playback: queue the whole library in its current order and start
   * at `index`. Repeating the call replaces the queue instead of duplicating it.
   */
  async playLibraryFrom(index: number) {
    const track = this.state.tracks[index];
    if (!track) return;
    if (!this.queueMatches(this.state.tracks)) {
      this.commitQueue(this.createQueueEntries(this.state.tracks), index);
    }
    await this.playQueueAt(index);
  }

  /** Legacy entry point for library playback, kept for the public API. */
  async playAt(index: number) {
    await this.playLibraryFrom(index);
  }

  /** Album playback: queue the album in library order and start at `startAt`. */
  async playAlbum(indices: readonly number[], startAt = 0) {
    const queueTracks = [...new Set(indices)]
      .map((index) => this.state.tracks[index])
      .filter((track): track is Track => !!track);
    if (!queueTracks.length) return;
    const start = Math.max(0, Math.min(Math.trunc(startAt), queueTracks.length - 1));
    this.commitQueue(this.createQueueEntries(queueTracks), start);
    await this.playQueueAt(start);
  }

  async playQueueAt(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= this.state.queue.length) return;
    await this.playTrack(index);
  }

  private async playTrack(index: number) {
    const track = this.state.queue[index]?.track;
    if (!track) return;
    const revision = ++this.playbackRevision;
    this.wantsPlayback = true;
    this.commit({
      current: index,
      playing: false,
      status: 'loading',
      duration: track.duration,
      position: 0,
      error: null,
    });
    this.clockAnchor = this.now();
    this.emit({
      type: 'track.changed',
      track: this.toPublicTrack(track),
      queueRevision: this.state.queueRevision,
    });
    this.emit({ type: 'state.changed', state: this.state.status });

    if (revision !== this.playbackRevision || this.resetting) return;
    const engine = this.ensureEngine();
    this.applyVolume();
    await engine.load(
      { id: track.id, url: track.url, durationHint: track.duration },
      { autoplay: true },
    );
    if (revision !== this.playbackRevision || this.resetting) return;
    if (engine.getSnapshot().phase === 'error') this.wantsPlayback = false;
  }

  async play(input?: { trackId?: string }) {
    if (input?.trackId) {
      await this.queue.play({ trackId: input.trackId });
      return;
    }
    if (this.state.current < 0 || !this.state.queue.length) {
      if (this.state.tracks.length) await this.playLibraryFrom(0);
      return;
    }
    const engine = this.ensureEngine();
    this.applyVolume();
    if (engine.getSnapshot().trackId !== this.state.queue[this.state.current]?.track.id) {
      await this.playQueueAt(this.state.current);
      return;
    }
    const revision = ++this.playbackRevision;
    this.wantsPlayback = true;
    this.commit({ status: 'loading', playing: false, error: null });
    this.emit({ type: 'state.changed', state: this.state.status });
    await engine.play();
    if (revision !== this.playbackRevision || this.resetting) return;
    if (engine.getSnapshot().phase === 'error') this.wantsPlayback = false;
  }

  async pause() {
    this.playbackRevision += 1;
    this.wantsPlayback = false;
    // Freeze the extrapolated position, not the last engine sample: otherwise
    // the clock jumps backwards by up to one `timeupdate` interval on pause.
    const position = this.getClock().positionSeconds;
    this.commit({ playing: false, status: this.state.current < 0 ? 'idle' : 'paused', position });
    this.clockAnchor = this.now();
    this.emit({ type: 'state.changed', state: this.state.status });
    await this.engine?.pause();
  }

  async stop() {
    this.playbackRevision += 1;
    this.wantsPlayback = false;
    this.commit({
      playing: false,
      status: this.state.current < 0 ? 'idle' : 'stopped',
      position: 0,
    });
    this.clockAnchor = this.now();
    this.emit({ type: 'state.changed', state: this.state.status });
    this.engine?.stop();
  }

  async toggle() {
    if (this.wantsPlayback || this.state.status === 'playing' || this.state.status === 'buffering') {
      await this.pause();
    } else {
      await this.play();
    }
  }

  async next() {
    if (!this.state.queue.length) return;
    const from = this.state.current < 0 ? -1 : this.state.current;
    await this.playQueueAt((from + 1) % this.state.queue.length);
  }

  async previous() {
    if (!this.state.queue.length) return;
    const from = this.state.current < 0 ? 0 : this.state.current;
    await this.playQueueAt((from - 1 + this.state.queue.length) % this.state.queue.length);
  }

  async seek(seconds: number): Promise<PlaybackProgress> {
    if (!Number.isFinite(seconds)) {
      throw new TypeError('seek seconds must be finite');
    }
    const engine = this.engine;
    if (!engine) return this.getProgress();
    const snapshot = engine.getSnapshot();
    const duration = this.state.queue[this.state.current]?.track.duration || snapshot.duration || 0;
    const position = Math.max(0, Math.min(seconds, duration));
    const seeking = engine.seek(position);
    this.commit({ position });
    this.clockAnchor = this.now();
    const progress = this.getProgress();
    this.emit({ type: 'progress', progress, clock: this.getClock() });
    await seeking;
    return progress;
  }

  setVolume(input: number | VolumeCommand) {
    const command: VolumeCommand = typeof input === 'number' ? { volume: input } : input;
    if (command.volume !== undefined) {
      if (!Number.isFinite(command.volume)) {
        throw new TypeError('volume must be finite');
      }
      const value = Math.max(0, Math.min(1, command.volume));
      this.state = {
        ...this.state,
        volume: value,
        lastVolume: value > 0 ? value : this.state.lastVolume,
        muted: command.muted ?? value === 0,
      };
    } else {
      this.state = {
        ...this.state,
        muted: command.muted,
      };
    }
    this.state.revision += 1;
    this.applyVolume();
    this.notifyState();
    this.emit({ type: 'volume.changed', volume: this.getVolume() });
  }

  setMuted(muted: boolean) {
    this.setVolume({ muted });
  }

  setFadeEnabled(enabled: boolean) {
    this.commit({ fadeEnabled: enabled });
    this.engine?.setFadeEnabled(enabled);
  }

  setAutoPlayOnImport(enabled: boolean) {
    if (this.state.autoPlayOnImport === enabled) return;
    this.commit({ autoPlayOnImport: enabled });
  }

  async dispose() {
    const imports = [...this.activeImports];
    this.importRevision += 1;
    this.resetting = true;
    this.clearMedia();
    const closing = this.detachEngine();
    this.startSession();
    this.state = initialState();
    this.clockAnchor = this.now();
    this.resetting = false;
    this.notifyState();
    this.emit({ type: 'track.changed', track: null, queueRevision: 0 });
    this.emit({ type: 'state.changed', state: 'idle' });
    await Promise.all([closing, Promise.allSettled(imports)]);
  }

  async observeHostBoot(bootId: string | undefined) {
    if (!bootId || bootId === this.hostBoot) return;
    const first = this.hostBoot === undefined;
    this.hostBoot = bootId;
    if (first) return;

    const imports = [...this.activeImports];
    this.importRevision += 1;
    this.resetting = true;
    this.clearMedia();
    const closing = this.detachEngine();
    const { volume, muted, lastVolume, fadeEnabled, autoPlayOnImport } = this.state;
    this.startSession();
    this.state = {
      ...initialState(),
      volume,
      muted,
      lastVolume,
      fadeEnabled,
      autoPlayOnImport,
    };
    this.clockAnchor = this.now();
    this.resetting = false;
    this.notifyState();
    this.emit({ type: 'track.changed', track: null, queueRevision: 0 });
    this.emit({ type: 'state.changed', state: 'idle' });
    await Promise.all([closing, Promise.allSettled(imports)]);
  }

  /** A new player session: fresh identity and a sequence that restarts. */
  private startSession() {
    this.sessionId = this.createId();
    this.eventSequence = 0;
  }

  private ensureEngine() {
    if (this.engine) return this.engine;
    const engine = this.createAudioEngine();
    this.engine = engine;
    engine.setFadeEnabled(this.state.fadeEnabled);
    this.applyVolume();
    this.unsubscribeEngine = engine.subscribe((snapshot) => {
      this.handleEngineSnapshot(engine, snapshot);
    });
    return engine;
  }

  private async detachEngine() {
    const engine = this.engine;
    if (!engine) return;
    this.unsubscribeEngine?.();
    this.unsubscribeEngine = undefined;
    this.engine = undefined;
    this.lastEngineSnapshot = undefined;
    await engine.dispose();
  }

  private handleEngineSnapshot(engine: AudioEngine, snapshot: ReturnType<AudioEngine['getSnapshot']>) {
    if (engine !== this.engine || this.resetting) return;
    const currentId = this.state.queue[this.state.current]?.track.id;
    if (snapshot.trackId !== currentId || (!snapshot.trackId && this.wantsPlayback)) return;

    const previous = this.state;
    const previousEngine = this.lastEngineSnapshot;
    this.lastEngineSnapshot = snapshot;
    const trackChanged = snapshot.trackId !== previousEngine?.trackId;
    const enginePositionChanged = trackChanged || snapshot.position !== previousEngine?.position;
    const engineDurationChanged =
      snapshot.duration > 0 && (trackChanged || snapshot.duration !== previousEngine?.duration);
    const positionChanged = enginePositionChanged && previous.position !== snapshot.position;
    const durationChanged = engineDurationChanged && previous.duration !== snapshot.duration;
    const status: PlaybackState =
      snapshot.phase === 'playing'
        ? 'playing'
        : snapshot.phase === 'buffering'
          ? 'buffering'
          : snapshot.phase === 'loading'
            ? 'loading'
            : snapshot.phase === 'error'
              ? 'error'
              : snapshot.phase === 'idle' || snapshot.phase === 'closed'
                ? previous.current < 0 ? 'idle' : 'stopped'
                : 'paused';
    const statusChanged = previous.status !== status || previous.playing !== (snapshot.phase === 'playing');
    const error = snapshot.error
      ? { code: snapshot.error.code, message: snapshot.error.message, fatal: false }
      : null;
    const errorChanged = previous.error?.code !== error?.code || previous.error?.message !== error?.message;
    if (snapshot.phase === 'error') this.wantsPlayback = false;

    this.state = {
      ...previous,
      position: enginePositionChanged ? snapshot.position : previous.position,
      duration: engineDurationChanged ? snapshot.duration : previous.duration,
      playing: snapshot.phase === 'playing',
      status,
      error,
      revision: previous.revision + 1,
    };
    if (positionChanged || statusChanged) this.clockAnchor = this.now();
    this.notifyState();

    if (positionChanged || durationChanged) {
      this.emit({ type: 'progress', progress: this.getProgress(), clock: this.getClock() });
    }
    if (errorChanged && error) this.emit({ type: 'error', error });
    if (statusChanged) this.emit({ type: 'state.changed', state: status });
    if (snapshot.phase === 'ended') {
      this.wantsPlayback = false;
      const track = previous.queue[previous.current]?.track;
      if (track) this.emit({ type: 'ended', track: this.toPublicTrack(track) });
      void this.next();
    }
  }

  private clearMedia() {
    this.playbackRevision += 1;
    this.wantsPlayback = false;
    this.stopMedia();
    this.revokeTracks(this.state.tracks);
  }

  private stopMedia() {
    const resetting = this.resetting;
    this.resetting = true;
    try {
      this.engine?.stop();
      this.lastEngineSnapshot = undefined;
    } finally {
      this.resetting = resetting;
    }
  }

  private commit(patch: Partial<PlayerState>) {
    this.state = {
      ...this.state,
      ...patch,
      queueRevision:
        patch.queue || patch.tracks ? this.state.queueRevision + 1 : this.state.queueRevision,
      revision: this.state.revision + 1,
    };
    this.notifyState();
  }

  private createQueueEntries(tracks: readonly Track[]): QueueEntry[] {
    return tracks.map((track) => ({ id: `queue-${++this.queueEntrySequence}`, track }));
  }

  private queueMatches(tracks: readonly Track[]): boolean {
    return (
      this.state.queue.length === tracks.length &&
      this.state.queue.every((entry, index) => entry.track === tracks[index])
    );
  }

  private commitQueue(
    queue: QueueEntry[],
    current: number,
    extra: Partial<PlayerState> = {},
  ) {
    this.commit({ ...extra, queue, current });
    this.emit({ type: 'queue.changed', revision: this.state.queueRevision });
  }

  private moveQueueSlot(from: number, to: number) {
    const queue = this.state.queue;
    if (!Number.isInteger(from) || from < 0 || from >= queue.length) return;
    if (!Number.isFinite(to)) return;
    const target = Math.max(0, Math.min(queue.length - 1, Math.trunc(to)));
    if (from === target) return;
    const selected = queue[this.state.current];
    const nextQueue = [...queue];
    const [entry] = nextQueue.splice(from, 1);
    nextQueue.splice(target, 0, entry);
    this.commitQueue(nextQueue, selected ? nextQueue.indexOf(selected) : -1);
  }

  private applyQueueRemoval(nextQueue: QueueEntry[]) {
    const selected = this.state.queue[this.state.current];
    if (nextQueue.length === this.state.queue.length) return;
    if (!selected || nextQueue.includes(selected)) {
      this.commitQueue(nextQueue, selected ? nextQueue.indexOf(selected) : -1);
      return;
    }
    this.playbackRevision += 1;
    this.wantsPlayback = false;
    this.stopMedia();
    const current = nextQueue.length
      ? Math.min(Math.max(this.state.current, 0), nextQueue.length - 1)
      : -1;
    this.commitQueue(nextQueue, current, {
      playing: false,
      status: nextQueue.length ? 'stopped' : 'idle',
      position: 0,
      duration: nextQueue[current]?.track.duration ?? 0,
      error: null,
    });
    this.emit({
      type: 'track.changed',
      track: this.getCurrentTrack(),
      queueRevision: this.state.queueRevision,
    });
    this.emit({ type: 'state.changed', state: this.state.status });
  }

  /**
   * Library imports/removals update queue slots by id (not by object identity),
   * so a refreshed file keeps its place in the play queue.
   */
  private commitTrackChange(
    nextTracks: Track[],
    removed: readonly Track[],
    extra: Partial<PlayerState> = {},
  ) {
    const currentEntry = this.state.queue[this.state.current];
    const removedIds = new Set(removed.map((track) => track.id));
    const nextById = new Map(nextTracks.map((track) => [track.id, track]));
    const removesCurrent = !!currentEntry && removedIds.has(currentEntry.track.id);
    const nextQueue: QueueEntry[] = [];
    for (const entry of this.state.queue) {
      if (removedIds.has(entry.track.id)) continue;
      const replacement = nextById.get(entry.track.id);
      nextQueue.push(replacement && replacement !== entry.track ? { ...entry, track: replacement } : entry);
    }
    let patch: Partial<PlayerState> = { ...extra, tracks: nextTracks, queue: nextQueue };

    if (removesCurrent) {
      this.playbackRevision += 1;
      this.wantsPlayback = false;
      this.stopMedia();
      const current = nextQueue.length
        ? Math.min(Math.max(this.state.current, 0), nextQueue.length - 1)
        : -1;
      patch = {
        ...patch,
        current,
        playing: false,
        status: nextQueue.length ? 'stopped' : 'idle',
        position: 0,
        duration: nextQueue[current]?.track.duration ?? 0,
        error: null,
      };
    } else if (currentEntry) {
      const selected = nextQueue.find((entry) => entry.id === currentEntry.id);
      patch.current = selected
        ? nextQueue.indexOf(selected)
        : nextQueue.findIndex((entry) => entry.track.id === currentEntry.track.id);
    }

    this.commit(patch);
    this.revokeTracks(removed);
    this.emit({ type: 'queue.changed', revision: this.state.queueRevision });
    if (removesCurrent) {
      this.emit({
        type: 'track.changed',
        track: this.getCurrentTrack(),
        queueRevision: this.state.queueRevision,
      });
      this.emit({ type: 'state.changed', state: this.state.status });
    }
  }

  private notifyState() {
    for (const listener of [...this.stateListeners]) listener(this.state);
  }

  private emit(event: PlayerEventInput) {
    this.eventSequence += 1;
    const value = {
      ...event,
      ...(event.type === 'error' ? { error: this.toPublicError(event.error) } : {}),
      sessionId: this.sessionId,
      sequence: this.eventSequence,
      emittedAt: Date.now(),
    } as PlayerEvent;
    for (const entry of [...this.eventListeners]) {
      if (entry.events && !entry.events.includes(value.type)) continue;
      try {
        entry.listener(value);
      } catch (error) {
        if (typeof reportError === 'function') reportError(error);
        else console.error(error);
      }
    }
  }

  private applyVolume() {
    this.engine?.setVolume(this.state.muted ? 0 : this.state.volume);
  }

  private clampPosition(position: number) {
    if (!Number.isFinite(position)) return 0;
    return Math.max(0, Math.min(position, this.state.duration || Infinity));
  }

  private revokeTracks(tracks: readonly Track[]) {
    const urls = new Set<string>();
    for (const track of tracks) {
      urls.add(track.url);
      if (track.cover) urls.add(track.cover);
    }
    for (const url of urls) URL.revokeObjectURL(url);
  }

  /**
   * Projection from the internal `Track` to the public shape. Only stable,
   * display-facing fields cross the boundary: no object URL, no `File`, no
   * relative path, no internal lyric array.
   */
  private toPublicTrack(track: Track): PlayerTrack {
    return {
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      // A track carries exactly one artwork; `id` names it without leaking the
      // blob URL that the renderer uses internally.
      artwork: track.cover
        ? { id: track.id, mimeType: track.coverMimeType ?? 'image/*' }
        : undefined,
      // Same id that `librarySource.open()` accepts; absent when the track has
      // no readable bytes (for example a synthetic or persisted-only entry).
      source: track.file ? { id: `audio:${track.id}`, kind: 'audio' } : undefined,
    };
  }

  private toPublicError(error: PlayerState['error']): PlayerSnapshot['error'] {
    return error ? { code: error.code, message: error.message, fatal: error.fatal } : null;
  }
}

const AUDIO_FILE = /\.(mp3|m4a|aac|ogg|opus|wav|flac|webm)$/i;
const IMPORT_CHUNK_SIZE = 8;
const FALLBACK_ROOT = '所选目录';

interface DirectoryEntry {
  file: File;
  relativePath: string;
  rootName: string;
  rootKey: string;
}

function normalizePathKey(value: string) {
  return value.normalize('NFC').replace(/\\/g, '/').replace(/\/+$/, '').trim().toLowerCase();
}

/**
 * The renderer never sees absolute paths, so the chosen root folder name is the
 * only directory identity available. Files without a relative path fall back to
 * a synthetic root so plain file selections still import.
 */
function collectDirectoryEntries(files: FileList | File[]): DirectoryEntry[] {
  const items = Array.from(files);
  const hasRelativePath = items.some((file) => !!file.webkitRelativePath);
  const entries: DirectoryEntry[] = [];
  for (const file of items) {
    const path = (file.webkitRelativePath || '').replace(/\\/g, '/');
    const separator = path.indexOf('/');
    const rootName = separator > 0
      ? path.slice(0, separator)
      : hasRelativePath
        ? ''
        : FALLBACK_ROOT;
    if (!rootName) continue;
    const relativePath = separator > 0
      ? path.slice(separator + 1)
      : path || file.name;
    entries.push({ file, relativePath, rootName, rootKey: normalizePathKey(rootName) });
  }
  return entries;
}

function groupDirectoryEntries(entries: DirectoryEntry[]): DirectoryEntry[][] {
  const groups = new Map<string, DirectoryEntry[]>();
  for (const entry of entries) {
    const group = groups.get(entry.rootKey);
    if (group) group.push(entry);
    else groups.set(entry.rootKey, [entry]);
  }
  return [...groups.values()];
}

/** FNV-1a over sorted relative paths, sizes and mtimes: cheap, stable, no IO. */
function directorySignature(entries: DirectoryEntry[]): string {
  const lines = entries
    .map((entry) =>
      `${entry.relativePath.toLowerCase()}\u0000${entry.file.size}\u0000${entry.file.lastModified}`,
    )
    .sort();
  let hash = 0x811c9dc5;
  for (const line of lines) {
    for (let index = 0; index < line.length; index += 1) {
      hash ^= line.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0x1f;
    hash = Math.imul(hash, 0x01000193);
  }
  return `${entries.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

function replaceDirectory(
  directories: readonly MusicDirectory[],
  next: MusicDirectory,
): MusicDirectory[] {
  const index = directories.findIndex((directory) => directory.id === next.id);
  if (index < 0) return [...directories, next];
  const copy = [...directories];
  copy[index] = next;
  return copy;
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return '无法读取音频文件';
}
