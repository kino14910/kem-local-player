/**
 * Renderer-to-Host command channel for persistent library rows.
 *
 * KEM has no general Host RPC, so a hidden client-controlled setting carries
 * the absolute paths whose files were moved to the OS trash. The Host deletes
 * only its own SQLite rows; it never touches the filesystem.
 */
export const LIBRARY_SYNC_KEY = 'local-player.librarySync';

/** KEM rejects plugin setting strings longer than 4096 characters. */
export const LIBRARY_SYNC_VALUE_LIMIT = 4096;
export const LIBRARY_SYNC_BATCH_BYTES = 3800;
export const LIBRARY_SYNC_BATCH_PATHS = 40;
const MAX_PATH_LENGTH = 4096;
const MAX_COMMAND_ID = 64;

export interface LibrarySyncCommand {
  id: string;
  paths: string[];
}

export function formatLibrarySync(id: string, paths: readonly string[]): string {
  return JSON.stringify({ id, paths: [...paths] } satisfies LibrarySyncCommand);
}

export function parseLibrarySync(value: unknown): LibrarySyncCommand | null {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > LIBRARY_SYNC_VALUE_LIMIT
  )
    return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const { id, paths } = parsed as Partial<LibrarySyncCommand>;
  if (
    typeof id !== 'string' ||
    !id ||
    id.length > MAX_COMMAND_ID ||
    !Array.isArray(paths) ||
    !paths.length ||
    paths.length > LIBRARY_SYNC_BATCH_PATHS
  )
    return null;
  if (
    !paths.every(
      (path) =>
        typeof path === 'string' && path.length > 0 && path.length <= MAX_PATH_LENGTH,
    )
  )
    return null;
  return { id, paths: [...new Set(paths)] };
}

/** Pack paths into setting-sized commands; order is preserved. */
export function batchLibrarySyncPaths(paths: readonly string[]): string[][] {
  const unique = [...new Set(paths.filter((path) => typeof path === 'string' && path))];
  const batches: string[][] = [];
  let current: string[] = [];
  let size = 16;

  for (const path of unique) {
    const cost = JSON.stringify(path).length + 1;
    if (
      current.length &&
      (current.length >= LIBRARY_SYNC_BATCH_PATHS ||
        size + cost > LIBRARY_SYNC_BATCH_BYTES)
    ) {
      batches.push(current);
      current = [];
      size = 16;
    }
    current.push(path);
    size += cost;
  }
  if (current.length) batches.push(current);
  return batches;
}
