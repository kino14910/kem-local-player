import { opendir, realpath, stat } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { audioExtension } from './metadata.ts';
import { normalizePathKey } from './paths.ts';
import type { ImportWarning } from '../../src/shared/library-protocol.ts';

export interface ScannedFile {
  absolutePath: string;
  pathKey: string;
  relativePath: string;
  fileName: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface ScanResult {
  rootPath: string;
  audioFiles: ScannedFile[];
  warnings: ImportWarning[];
  complete: boolean;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
}

export async function scanMusicDirectory(
  requestedRoot: string,
  options: { signal?: AbortSignal; onVisited?: (count: number) => void } = {},
): Promise<ScanResult> {
  throwIfAborted(options.signal);
  const rootPath = await realpath(requestedRoot);
  const rootStat = await stat(rootPath);
  if (!rootStat.isDirectory()) throw new Error(`Not a directory: ${requestedRoot}`);

  const files: ScannedFile[] = [];
  const warnings: ImportWarning[] = [];
  let visited = 0;

  async function walk(directory: string): Promise<void> {
    throwIfAborted(options.signal);
    let entries;
    try {
      entries = await opendir(directory);
    } catch (error) {
      if (directory === rootPath) throw error;
      warnings.push({
        path: directory,
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    for await (const entry of entries) {
      throwIfAborted(options.signal);
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolutePath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!audioExtension(entry.name)) continue;

      try {
        const info = await stat(absolutePath);
        files.push({
          absolutePath,
          pathKey: normalizePathKey(absolutePath),
          relativePath: relative(rootPath, absolutePath).split(sep).join('/'),
          fileName: basename(absolutePath),
          sizeBytes: info.size,
          mtimeMs: Math.trunc(info.mtimeMs),
        });
        visited += 1;
        options.onVisited?.(visited);
      } catch (error) {
        warnings.push({
          path: absolutePath,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  await walk(rootPath);

  const audioFiles = files
    .filter((file) => audioExtension(file.fileName))
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  return { rootPath, audioFiles, warnings, complete: warnings.length === 0 };
}
