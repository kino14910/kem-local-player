import { isAbsolute, normalize, relative, resolve, sep } from 'node:path';

export function normalizePathKey(value: string): string {
  const normalized = normalize(resolve(value));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function normalizeTextKey(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('zh-CN');
}

export function isPathInside(root: string, candidate: string): boolean {
  const rel = relative(normalizePathKey(root), normalizePathKey(candidate));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
