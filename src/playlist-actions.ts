/** Pure selection helpers shared by the playlist table and its tests. */

export interface ContextTargetsInput {
  /** True while the playlist is in multi-select mode. */
  readonly selectionMode: boolean;
  /** The row under the pointer. */
  readonly targetId: string;
}

export interface ContextTargets {
  /** Tracks the context menu applies to; empty means no menu. */
  readonly ids: string[];
}

export interface DeleteTracksResult {
  removedIds: string[];
  missingCount: number;
  failures: { trackId: string; title: string; message: string }[];
}

/**
 * A right-click targets its own row. Multi-select mode owns the pointer for
 * range selection and shows no context menu.
 */
export function resolveContextTargets(input: ContextTargetsInput): ContextTargets {
  if (input.selectionMode) return { ids: [] };
  return { ids: [input.targetId] };
}

/** Inclusive range in table order; a missing anchor selects only the target. */
export function rangeIds(
  order: readonly string[],
  anchorId: string | null,
  targetId: string,
): string[] {
  if (!anchorId) return [targetId];
  const start = order.indexOf(anchorId);
  const end = order.indexOf(targetId);
  if (start < 0 || end < 0) return [targetId];
  const [from, to] = start <= end ? [start, end] : [end, start];
  return order.slice(from, to + 1);
}

export function selectionRecord(ids: readonly string[]): Record<string, boolean> {
  return Object.fromEntries([...new Set(ids)].map((id) => [id, true]));
}
