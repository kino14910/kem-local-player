import { realpath, realpathSync, statSync } from 'node:fs';
import { isAbsolute, normalize, resolve, sep } from 'node:path';

export function normalizePathKey(value: string): string {
  const normalized = normalize(resolve(value));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function normalizeTextKey(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('zh-CN');
}

/** Both paths must be canonical. Keep the actual spelling even on Windows,
 * where individual directories may be case-sensitive. */
export function isPathInside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root.endsWith(sep) ? root : root + sep);
}

export function canonicalAllowedRoots(roots: readonly string[] = []): string[] {
  if (!Array.isArray(roots)) throw new TypeError('allowedRoots must be an array of absolute directories');
  return [...new Set(roots.map((root) => {
    if (typeof root !== 'string' || !isAbsolute(root)) {
      throw new TypeError('allowedRoots must contain only absolute directories');
    }
    const canonical = realpathSync.native(root);
    if (!statSync(canonical).isDirectory()) throw new Error(`Not a directory: ${root}`);
    return canonical;
  }))];
}

export function realpathNative(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    realpath.native(path, (error, resolved) => error ? reject(error) : resolve(resolved));
  });
}
