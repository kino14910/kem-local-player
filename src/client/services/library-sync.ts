import type { DesktopApi } from '@kem/client-api';
import {
  LIBRARY_SYNC_KEY,
  batchLibrarySyncPaths,
  formatLibrarySync,
} from '../../shared/library-sync.ts';

export interface LibrarySyncRuntime {
  /** Mirrors removed absolute paths into the Host SQLite library. */
  notifyRemoved(paths: readonly string[]): Promise<void>;
}

/**
 * The hidden setting is the only renderer-to-Host channel. Writes are
 * serialized so each batch is persisted before the next one replaces it.
 */
export function createLibrarySync(desktop: DesktopApi | undefined): LibrarySyncRuntime {
  let sequence = 0;
  let writing: Promise<unknown> = Promise.resolve();

  return {
    notifyRemoved(paths) {
      for (const batch of batchLibrarySyncPaths(paths)) {
        const id = commandId(sequence++);
        const value = formatLibrarySync(id, batch);
        writing = writing
          .then(() => desktop?.setSetting(LIBRARY_SYNC_KEY, value))
          .catch((error) => {
            console.warn('无法同步曲库删除记录', error);
          });
      }
      return writing.then(() => undefined);
    },
  };
}

function commandId(sequence: number): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${sequence.toString(36)}`;
}
