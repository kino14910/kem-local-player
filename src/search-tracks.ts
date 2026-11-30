/**
 * 参与搜索的最小字段集合。
 * `Track` 结构上满足该接口，测试与复用也可以只提供这几个字段。
 */
export interface SearchableTrack {
  readonly name?: string;
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
}

/** 命中项：`index` 是原始曲库下标，供 PlaylistView 的 Selection / playAt 使用。 */
export interface TrackMatch<T extends SearchableTrack = SearchableTrack> {
  track: T;
  index: number;
}

/** 搜索字段：歌曲名、艺术家、专辑名、文件名。 */
const SEARCH_FIELDS = ['title', 'artist', 'album', 'name'] as const;

const FIELD_SEPARATOR = '\n';

function fold(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC').toLocaleLowerCase('zh-CN') : '';
}

/**
 * 把查询串折叠为小写词元：NFKC 归一（全角转半角）、忽略大小写、按空白切分。
 * 多个词元之间是「与」关系，空查询返回空数组。
 */
export function searchQueryTokens(query: string | null | undefined): string[] {
  if (typeof query !== 'string') return [];
  const folded = fold(query).trim();
  if (!folded) return [];
  return folded.split(/\s+/).filter(Boolean);
}

/** 查询是否有效（非空且包含非空白字符）。 */
export function hasSearchQuery(query: string | null | undefined): boolean {
  return searchQueryTokens(query).length > 0;
}

function buildHaystack(track: SearchableTrack): string {
  let haystack = '';
  for (const field of SEARCH_FIELDS) {
    const value = fold(track[field]);
    if (!value) continue;
    haystack = haystack ? `${haystack}${FIELD_SEPARATOR}${value}` : value;
  }
  return haystack;
}

/**
 * 在曲库中检索，返回命中项及其原始下标。
 * 不修改入参数组与歌曲对象，保持曲库原顺序，空查询返回全部曲目。
 */
export function searchTrackMatches<T extends SearchableTrack>(
  tracks: readonly T[],
  query: string | null | undefined,
): TrackMatch<T>[] {
  const tokens = searchQueryTokens(query);
  if (!tokens.length) return tracks.map((track, index) => ({ track, index }));

  const matches: TrackMatch<T>[] = [];
  tracks.forEach((track, index) => {
    const haystack = buildHaystack(track);
    if (!haystack) return;
    if (tokens.every((token) => haystack.includes(token))) matches.push({ track, index });
  });
  return matches;
}

/**
 * 只要歌曲对象的检索入口，逻辑与 {@link searchTrackMatches} 完全一致。
 * 需要原始下标（排序、选中、播放定位）时直接用 `searchTrackMatches`。
 */
export function searchTracks<T extends SearchableTrack>(
  tracks: readonly T[],
  query: string | null | undefined,
): T[] {
  return searchTrackMatches(tracks, query).map(({ track }) => track);
}
