import type {
  DesktopApi,
  DesktopFileActionResult,
  DesktopFileErrorCode,
} from '@kem/client-api';
import type { Track } from '../core/player-service.ts';

export type TrackFileFailureCode =
  | 'UNAVAILABLE'
  | 'NO_PATH'
  | DesktopFileErrorCode;

export interface TrackFileFailure {
  trackId: string;
  title: string;
  code: TrackFileFailureCode;
  message: string;
}

export interface TrackTrashResult {
  removed: Track[];
  /** Removed tracks whose file was already absent before the operation. */
  missingIds: string[];
  /** Absolute paths to mirror into the host SQLite library. */
  paths: string[];
  failures: TrackFileFailure[];
}

export interface TrackFilesRuntime {
  readonly available: boolean;
  reveal(track: Track): Promise<void>;
  trash(tracks: readonly Track[]): Promise<TrackTrashResult>;
}

export class TrackFileError extends Error {
  readonly code: TrackFileFailureCode;

  constructor(code: TrackFileFailureCode, message: string) {
    super(message);
    this.name = 'TrackFileError';
    this.code = code;
  }
}

const TRASH_BATCH_SIZE = 200;

/**
 * File operations stay behind KEM's Main-process bridge: the renderer only
 * resolves the user's `File` grant to a path and never touches the filesystem.
 */
export function createTrackFiles(desktop: DesktopApi | undefined): TrackFilesRuntime {
  const files = desktop?.files;
  const available =
    !!files &&
    typeof files.pathFor === 'function' &&
    typeof files.reveal === 'function' &&
    typeof files.trash === 'function';

  function resolvePath(track: Track): string | null {
    if (!available || !track.file) return null;
    try {
      const path = files.pathFor(track.file);
      return typeof path === 'string' && path ? path : null;
    } catch {
      return null;
    }
  }

  return {
    available,

    async reveal(track) {
      if (!available) throw new TrackFileError('UNAVAILABLE', '当前宿主不支持打开文件夹');
      const path = resolvePath(track);
      if (!path) throw new TrackFileError('NO_PATH', '无法获取歌曲的本地路径');
      let result: DesktopFileActionResult;
      try {
        result = await files.reveal(path);
      } catch (error) {
        throw new TrackFileError('FAILED', describe(error, '打开文件夹失败'));
      }
      if (!result.ok) {
        throw new TrackFileError(
          result.code ?? 'FAILED',
          describeResult(result.code, result.message),
        );
      }
    },

    async trash(tracks) {
      if (!available)
        return {
          removed: [],
          missingIds: [],
          paths: [],
          failures: tracks.map((track) =>
            failure(track, 'UNAVAILABLE', '当前宿主不支持删除本地文件'),
          ),
        };

      const entries = tracks.map((track) => ({ track, path: resolvePath(track) }));
      const failures: TrackFileFailure[] = [];
      const targets: Array<{ track: Track; path: string }> = [];
      for (const entry of entries) {
        if (entry.path) targets.push({ track: entry.track, path: entry.path });
        else failures.push(failure(entry.track, 'NO_PATH', '无法获取歌曲的本地路径'));
      }
      if (!targets.length)
        return { removed: [], missingIds: [], paths: [], failures };

      const uniquePaths = [...new Set(targets.map((entry) => entry.path))];
      const results: DesktopFileActionResult[] = [];
      let batchError: string | undefined;
      for (let offset = 0; offset < uniquePaths.length; offset += TRASH_BATCH_SIZE) {
        try {
          results.push(
            ...(await files.trash(uniquePaths.slice(offset, offset + TRASH_BATCH_SIZE))),
          );
        } catch (error) {
          // Earlier batches may already be in the trash; only the remaining
          // paths fail so the library still drops the confirmed deletions.
          batchError = describe(error, '移动到系统回收站失败');
          break;
        }
      }

      const byPath = new Map(results.map((result) => [result.path, result]));
      const removed: Track[] = [];
      const missingIds: string[] = [];
      const paths: string[] = [];
      for (const entry of targets) {
        const result = byPath.get(entry.path);
        if (!result) {
          failures.push(
            failure(entry.track, 'FAILED', batchError ?? '宿主没有返回删除结果'),
          );
          continue;
        }
        if (result.ok || result.missing) {
          removed.push(entry.track);
          paths.push(entry.path);
          if (result.missing) missingIds.push(entry.track.id);
          continue;
        }
        failures.push(
          failure(
            entry.track,
            result.code ?? 'FAILED',
            describeResult(result.code, result.message),
          ),
        );
      }
      return { removed, missingIds, paths, failures };
    },
  };
}

function failure(
  track: Track,
  code: TrackFileFailureCode,
  message: string,
): TrackFileFailure {
  return { trackId: track.id, title: track.title, code, message };
}

function describe(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function describeResult(
  code: DesktopFileErrorCode | undefined,
  message: string | undefined,
): string {
  if (code === 'NOT_FOUND') return '文件不存在，可能已被移动或删除';
  if (code === 'PERMISSION_DENIED') return '没有权限操作该文件';
  if (code === 'INVALID_PATH') return '文件路径无效';
  return message ? `文件操作失败：${message}` : '文件操作失败';
}
