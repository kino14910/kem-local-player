import { randomUUID } from 'node:crypto';
import { basename, isAbsolute } from 'node:path';
import type {
  ImportJob,
  ImportProgress,
  ImportResult,
  ImportWarning,
  LibraryService,
  PlayerSettings,
  TrackDetail,
  TrackSummary,
} from '../../src/shared/library-protocol.ts';
import type { LibraryRepository, TrackUpsert } from '../database/repository.ts';
import { checkScanPath, scanMusicDirectory, type ScannedFile } from './scanner.ts';
import { readTrackMetadata } from './metadata.ts';
import { canonicalAllowedRoots, isPathInside, normalizePathKey, realpathNative } from './paths.ts';

interface ServiceOptions {
  allowedRoots?: readonly string[];
  batchSize?: number;
  metadataConcurrency?: number;
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function abortError(): DOMException {
  return new DOMException('Import cancelled', 'AbortError');
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  let failed = false;
  async function worker(): Promise<void> {
    while (!failed && cursor < items.length) {
      const index = cursor++;
      try {
        results[index] = await mapper(items[index], index);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  const settled = await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  for (const result of settled) {
    if (result.status === 'rejected') throw result.reason;
  }
  return results;
}

export class LocalLibraryService implements LibraryService {
  private readonly repository: LibraryRepository;
  private readonly jobs = new Map<string, AbortController>();
  private readonly activeImports = new Set<Promise<ImportResult>>();
  private readonly listeners = new Set<(progress: ImportProgress) => void>();
  private readonly allowedRoots: readonly string[];
  // Source ownership and finalization are serialized for this SQLite library.
  private importTail = Promise.resolve();
  private readonly batchSize: number;
  private readonly metadataConcurrency: number;
  private closed = false;
  private closePromise: Promise<void> | null = null;

  constructor(
    repository: LibraryRepository,
    options: ServiceOptions = {},
  ) {
    this.repository = repository;
    this.allowedRoots = canonicalAllowedRoots(options.allowedRoots);
    this.batchSize = positiveInteger(options.batchSize, 100);
    this.metadataConcurrency = positiveInteger(options.metadataConcurrency, 3);
  }

  private ensureOpen(): void {
    if (this.closed) throw new Error('Library service is closed');
  }

  private emit(progress: ImportProgress): void {
    for (const listener of this.listeners) {
      try {
        listener(progress);
      } catch {
        // A consumer failure must not abort a committed import batch.
      }
    }
  }

  onProgress(listener: (progress: ImportProgress) => void): () => void {
    this.ensureOpen();
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async listTracks(): Promise<TrackSummary[]> {
    this.ensureOpen();
    return this.repository.listTracks();
  }

  async getTrack(id: number): Promise<TrackDetail | null> {
    this.ensureOpen();
    const track = this.repository.getTrack(id);
    if (!track) return null;
    return {
      id: track.id,
      name: track.fileName,
      title: track.title,
      artist: track.artistText,
      album: track.album,
      duration: track.durationMs / 1000,
      status: track.status,
      cover:
        track.cover && track.coverMime
          ? { mime: track.coverMime, data: track.cover.toString('base64') }
          : undefined,
    };
  }

  /**
   * Removes rows for files that were moved to the OS trash. Only absolute
   * paths are considered; unknown paths are ignored, never recreated.
   */
  async removeTracksByPaths(paths: readonly string[]): Promise<number> {
    this.ensureOpen();
    if (!Array.isArray(paths)) throw new TypeError('Track paths must be an array');
    const keys = paths
      .filter((path): path is string => typeof path === 'string' && isAbsolute(path))
      .map((path) => normalizePathKey(path));
    return this.repository.deleteTracksByPathKeys(keys);
  }

  addSource(rootPath: string): Promise<ImportJob> {
    this.ensureOpen();
    const jobId = randomUUID();
    const controller = new AbortController();
    this.jobs.set(jobId, controller);
    const promise = this.importTail
      .then(() => this.runImport(jobId, rootPath, controller.signal))
      .finally(() => {
        this.jobs.delete(jobId);
        this.activeImports.delete(promise);
      });
    this.importTail = promise.then(() => {}, () => {});
    this.activeImports.add(promise);
    return Promise.resolve({ id: jobId, sourceId: null, promise });
  }

  private async runImport(
    jobId: string,
    requestedRoot: string,
    signal: AbortSignal,
  ): Promise<ImportResult> {
    if (signal.aborted) throw abortError();
    if (typeof requestedRoot !== 'string' || !isAbsolute(requestedRoot)) {
      throw new Error('Music source must be an absolute directory path');
    }

    if (!this.allowedRoots.length) throw new Error('Music source is outside allowedRoots');
    const root = await realpathNative(requestedRoot);
    if (signal.aborted) throw abortError();
    if (!this.allowedRoots.some((allowed) => isPathInside(allowed, root))) {
      throw new Error('Music source is outside allowedRoots');
    }
    const sources = this.repository.listSources();
    const existing = sources.find((source) => source.root_path === root);
    const rootKey = normalizePathKey(root);
    if (sources.some((source) => source.root_path !== root && (
      normalizePathKey(source.root_path) === rootKey ||
      isPathInside(source.root_path, root) || isPathInside(root, source.root_path)
    ))) {
      throw new Error('Music source overlaps an existing library source');
    }

    this.emit({ jobId, phase: 'scanning', processed: 0, total: 0, warningCount: 0 });
    const scan = await scanMusicDirectory(root, {
      canonicalRoot: root,
      signal,
      onVisited: (processed) =>
        this.emit({ jobId, phase: 'scanning', processed, total: 0, warningCount: 0 }),
    });
    if (signal.aborted) throw abortError();
    const sourceId = this.repository.upsertSource(existing?.root_path_key ?? rootKey, root, basename(root));
    const warnings: ImportWarning[] = [...scan.warnings];
    const seenPathKeys = new Set<string>();
    let added = 0;
    let updated = 0;
    let unchanged = 0;
    let processed = 0;

    for (let offset = 0; offset < scan.audioFiles.length; offset += this.batchSize) {
      if (signal.aborted) throw abortError();
      const batch = scan.audioFiles.slice(offset, offset + this.batchSize);
      this.emit({
        jobId,
        phase: 'metadata',
        processed,
        total: scan.audioFiles.length,
        warningCount: warnings.length,
      });
      const inputs = await mapLimit(batch, this.metadataConcurrency, async (file) => {
        if (signal.aborted) throw abortError();
        const info = await checkScanPath(root, file.absolutePath);
        if (!info.isFile()) throw new Error(`Not a regular file: ${file.absolutePath}`);
        if (signal.aborted) throw abortError();
        const metadata = await readTrackMetadata(file.absolutePath);
        if (metadata.errorMessage) {
          warnings.push({ path: file.absolutePath, message: metadata.errorMessage });
        }
        seenPathKeys.add(file.pathKey);
        return this.toUpsert(sourceId, file, metadata);
      });

      this.emit({
        jobId,
        phase: 'writing',
        processed,
        total: scan.audioFiles.length,
        warningCount: warnings.length,
      });
      if (signal.aborted) throw abortError();
      const results = this.repository.upsertTracks(inputs);
      for (const result of results) {
        if (result.created) added += 1;
        else if (result.changed) updated += 1;
        else unchanged += 1;
      }
      processed += batch.length;
      this.emit({
        jobId,
        phase: 'writing',
        processed,
        total: scan.audioFiles.length,
        warningCount: warnings.length,
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    if (signal.aborted) throw abortError();
    this.emit({
      jobId,
      phase: 'finalizing',
      processed,
      total: scan.audioFiles.length,
      warningCount: warnings.length,
    });
    if (signal.aborted) throw abortError();
    const missing = scan.complete ? this.repository.markMissing(sourceId, seenPathKeys) : 0;
    const result = { sourceId, added, updated, unchanged, missing, warnings };
    this.emit({
      jobId,
      phase: 'done',
      processed,
      total: scan.audioFiles.length,
      warningCount: warnings.length,
    });
    return result;
  }

  private toUpsert(
    sourceId: number,
    file: ScannedFile,
    metadata: Awaited<ReturnType<typeof readTrackMetadata>>,
  ): TrackUpsert {
    return {
      sourceId,
      pathKey: file.pathKey,
      relativePath: file.relativePath,
      fileName: file.fileName,
      sizeBytes: file.sizeBytes,
      mtimeMs: file.mtimeMs,
      title: metadata.title,
      artistText: metadata.artistText,
      artistNames: metadata.artistNames,
      albumTitle: metadata.albumTitle,
      durationMs: metadata.durationMs,
      cover: metadata.cover,
      coverMime: metadata.coverMime,
      // The legacy SQLite column remains for schema compatibility; lyrics are
      // resolved by `local-lyrics` through the public source API, not cached here.
      lyricsJson: null,
      errorMessage: metadata.errorMessage,
    };
  }

  async cancelImport(jobId: string): Promise<void> {
    this.jobs.get(jobId)?.abort();
  }

  async getSettings(): Promise<PlayerSettings> {
    this.ensureOpen();
    return this.repository.getSettings();
  }

  async updateSettings(patch: Partial<PlayerSettings>): Promise<PlayerSettings> {
    this.ensureOpen();
    if (
      patch.volume !== undefined &&
      (!Number.isFinite(patch.volume) || patch.volume < 0 || patch.volume > 1)
    ) {
      throw new RangeError('Volume must be between 0 and 1');
    }
    if (
      patch.unmuteVolume !== undefined &&
      (!Number.isFinite(patch.unmuteVolume) || patch.unmuteVolume <= 0 || patch.unmuteVolume > 1)
    ) {
      throw new RangeError('Unmute volume must be greater than 0 and at most 1');
    }
    return this.repository.updateSettings(patch);
  }

  close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closed = true;
    for (const controller of this.jobs.values()) controller.abort();
    this.closePromise = Promise.allSettled([...this.activeImports]).then(() => {
      this.jobs.clear();
      this.listeners.clear();
    });
    return this.closePromise;
  }
}
