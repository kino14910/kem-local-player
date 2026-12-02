/**
 * Same-directory `.lrc` discovery.
 *
 * Files never leave the import scan: this module only pairs an audio file with
 * a sibling lyric file by (directory, base name). Matching is exact — no
 * prefixes, no fuzzy matching — so `song.lrc` can never attach to
 * `song-remix.mp3`, and identical names in different directories stay apart.
 */
export interface SidecarEntry {
  readonly file: File;
  readonly name: string;
}

export interface SidecarIndex {
  readonly candidates: ReadonlyMap<string, readonly SidecarEntry[]>;
}

const LRC = /\.lrc$/i;

function normalizePart(value: string) {
  return value.normalize('NFC').toLowerCase();
}

/** `Album/01.flac` -> `{ key: 'album\u000001', base: '01' }` */
function locate(relativePath: string) {
  const path = relativePath.replace(/\\/g, '/');
  const slash = path.lastIndexOf('/');
  const directory = slash < 0 ? '' : path.slice(0, slash);
  const name = slash < 0 ? path : path.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  return {
    key: `${normalizePart(directory)}\u0000${normalizePart(base)}`,
    base,
  };
}

export function indexSidecars(
  entries: readonly { readonly file: File; readonly relativePath: string }[],
): SidecarIndex {
  const candidates = new Map<string, SidecarEntry[]>();
  for (const entry of entries) {
    if (!LRC.test(entry.file.name)) continue;
    const { key } = locate(entry.relativePath);
    const bucket = candidates.get(key);
    const sidecar = { file: entry.file, name: entry.file.name };
    if (bucket) bucket.push(sidecar);
    else candidates.set(key, [sidecar]);
  }
  for (const bucket of candidates.values()) {
    bucket.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  }
  return { candidates };
}

/**
 * Resolve the sidecar for one audio file.
 *
 * Preference: an exact-case `<base>.lrc`, then the first name in binary order,
 * which keeps the choice stable across scans on case-sensitive filesystems.
 */
export function findSidecar(index: SidecarIndex, audioRelativePath: string): SidecarEntry | undefined {
  const { key, base } = locate(audioRelativePath);
  const bucket = index.candidates.get(key);
  if (!bucket?.length) return undefined;
  const exact = `${base}.lrc`;
  return bucket.find((entry) => entry.name === exact) ?? bucket[0];
}
