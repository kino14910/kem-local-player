import type { Track } from '../../state/player-store.ts';

export type PlaylistColumnId =
  | 'select'
  | 'index'
  | 'cover'
  | 'title'
  | 'album'
  | 'artist'
  | 'duration';

export interface PlaylistColumnMeta {
  id: PlaylistColumnId;
  label: string;
  initialWidth: number;
  minWidth: number;
  maxWidth: number;
  /** Exposed in the header visibility menu; the selection column follows the multi-select toggle. */
  hideable: boolean;
  /** Width is pinned, so drag resizing and auto-fit skip the column. */
  fixedWidth?: boolean;
  /** Grows to absorb slack when the table is narrower than its container. */
  flexible?: boolean;
}

export const PLAYLIST_COLUMNS: readonly PlaylistColumnMeta[] = [
  { id: 'select', label: '选择', initialWidth: 46, minWidth: 46, maxWidth: 46, hideable: false, fixedWidth: true },
  { id: 'index', label: '#', initialWidth: 46, minWidth: 46, maxWidth: 46, hideable: true, fixedWidth: true },
  { id: 'cover', label: '封面', initialWidth: 62, minWidth: 52, maxWidth: 96, hideable: true },
  { id: 'title', label: '标题', initialWidth: 320, minWidth: 160, maxWidth: 720, hideable: false, flexible: true },
  { id: 'album', label: '专辑', initialWidth: 220, minWidth: 96, maxWidth: 480, hideable: true, flexible: true },
  { id: 'artist', label: '歌手', initialWidth: 200, minWidth: 96, maxWidth: 480, hideable: true, flexible: true },
  { id: 'duration', label: '时长', initialWidth: 84, minWidth: 64, maxWidth: 140, hideable: true },
];

export const COLUMN_META = Object.fromEntries(
  PLAYLIST_COLUMNS.map((column) => [column.id, column]),
) as Record<PlaylistColumnId, PlaylistColumnMeta>;

/** Column ids offered by the header context menu, in their default order. */
export const MENU_COLUMN_IDS: readonly PlaylistColumnId[] = PLAYLIST_COLUMNS.filter(
  (column) => column.id !== 'select',
).map((column) => column.id);

export const DEFAULT_COLUMN_ORDER: readonly PlaylistColumnId[] = PLAYLIST_COLUMNS.map(
  (column) => column.id,
);

export function selectionHiddenColumns(
  hidden: readonly PlaylistColumnId[],
  enabled: boolean,
  indexVisibleBefore: boolean,
): PlaylistColumnId[] {
  let next: PlaylistColumnId[] = enabled
    ? hidden.filter((id) => id !== 'select')
    : [...hidden.filter((id) => id !== 'select'), 'select']
  if (enabled) {
    if (!next.includes('index')) next = [...next, 'index']
  } else if (indexVisibleBefore) {
    next = next.filter((id) => id !== 'index')
  }
  return next
}

/** Horizontal cell padding plus slack for the ellipsis of the widest value. */
const CELL_PADDING = 26;
const FIT_SLACK = 14;

export function clampColumnWidth(id: PlaylistColumnId, width: number): number {
  const meta = COLUMN_META[id];
  if (!meta || !Number.isFinite(width)) return Math.round(width) || 120;
  return Math.round(Math.min(meta.maxWidth, Math.max(meta.minWidth, width)));
}

/** Width that fits the widest label without truncation, clamped to the column limits. */
export function fitColumnWidth(
  id: PlaylistColumnId,
  texts: readonly string[],
  measure: (text: string) => number,
): number {
  let widest = 0;
  for (const text of texts) {
    if (!text) continue;
    const width = measure(text);
    if (width > widest) widest = width;
  }
  return clampColumnWidth(id, widest + CELL_PADDING + FIT_SLACK);
}

/** Texts a column can display, used to size it against the whole library. */
export function columnTextValues(id: PlaylistColumnId, tracks: readonly Track[]): string[] {
  const label = COLUMN_META[id]?.label ?? '';
  switch (id) {
    case 'index':
      return [label, String(tracks.length)];
    case 'cover':
      return [label];
    case 'title':
      return [label, ...tracks.map((track) => track.title)];
    case 'album':
      return [label, ...tracks.map((track) => track.album || '—')];
    case 'artist':
      return [label, ...tracks.map((track) => track.artist)];
    case 'duration':
      return [label, '00:00:00'];
    default:
      return [];
  }
}

/** Moves `fromId` next to `toId`, keeping every other column in place. */
export function moveColumnId(
  order: readonly string[],
  fromId: string,
  toId: string,
): string[] {
  const next = [...order];
  const from = next.indexOf(fromId);
  const to = next.indexOf(toId);
  if (from < 0 || to < 0 || from === to || fromId === 'select' || toId === 'select') {
    return next;
  }
  const [moved] = next.splice(from, 1);
  const target = next.indexOf(toId);
  next.splice(from < to ? target + 1 : target, 0, moved);
  return next;
}

export { formatDuration } from '../../utils/format-time.ts';
