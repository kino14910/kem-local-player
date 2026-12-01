import {
  LIBRARY_SYNC_KEY,
  parseLibrarySync,
} from '../src/shared/library-sync.ts';

export interface LibrarySyncConfiguration {
  get(key: string): string | number | boolean | undefined;
  onChange?(
    listener: (change: { key: string; value: string | number | boolean }) => void,
  ): () => void;
}

/** Subset of a KEM Host plugin context used by the sync bridge. */
export interface LibrarySyncHost {
  inject?(deps: string[], callback: (ctx: LibrarySyncHost) => void): unknown;
  effect?(setup: () => () => void | Promise<void>): unknown;
  configuration?: LibrarySyncConfiguration;
}

export interface LibrarySyncTarget {
  removeTracksByPaths(paths: readonly string[]): Promise<number>;
}

/**
 * Applies renderer deletion commands to the Host SQLite rows. Files are
 * already in the OS trash; this channel never touches the filesystem.
 *
 * Services are injected optionally so a Host without configuration support
 * can still serve the in-memory renderer library.
 */
export function registerLibrarySync(
  host: LibrarySyncHost,
  library: LibrarySyncTarget,
): void {
  if (typeof host.inject !== 'function') {
    if (host.configuration) attachLibrarySync(host, library);
    return;
  }
  host.inject(['configuration'], (scope) => attachLibrarySync(scope, library));
}

function attachLibrarySync(host: LibrarySyncHost, library: LibrarySyncTarget): void {
  const configuration = host.configuration;
  const onChange = configuration?.onChange;
  if (!configuration || typeof onChange !== 'function') return;

  const stored = configuration.get(LIBRARY_SYNC_KEY);
  let last = typeof stored === 'string' ? stored : '';
  let closed = false;

  const off = onChange.call(configuration, (change) => {
    if (closed || change.key !== LIBRARY_SYNC_KEY) return;
    if (typeof change.value !== 'string' || change.value === last) return;
    last = change.value;
    const command = parseLibrarySync(change.value);
    if (!command) return;
    void library.removeTracksByPaths(command.paths).catch((error) => {
      console.warn('无法同步已删除曲目的 SQLite 记录', error);
    });
  });

  host.effect?.(() => () => {
    closed = true;
    off();
  });
}
