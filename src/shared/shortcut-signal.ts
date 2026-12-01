/**
 * Host-to-renderer command channel for player shortcuts.
 *
 * KEM declares and persists shortcuts in the Host, while playback lives in the
 * renderer. The Host appends each trigger to a bounded history in one hidden
 * setting; the renderer replays the actions it has not seen yet.
 */
export const SHORTCUT_SIGNAL_KEY = 'local-player.shortcutSignal';
export const SHORTCUT_SIGNAL_HISTORY_LIMIT = 32;

export type PlayerShortcutAction = 'previous' | 'next';

const actionCodes: Record<PlayerShortcutAction, string> = {
  previous: 'p',
  next: 'n',
};

const codeActions: Record<string, PlayerShortcutAction> = {
  p: 'previous',
  n: 'next',
};

/** `<total commands>:<codes of the retained tail>`, for example `12:npn`. */
const signalPattern = /^(\d+):([pn]*)$/;

export interface PlayerShortcutSignal {
  sequence: number;
  /** Oldest to newest, capped at {@link SHORTCUT_SIGNAL_HISTORY_LIMIT}. */
  actions: PlayerShortcutAction[];
}

export function parsePlayerShortcutSignal(value: unknown): PlayerShortcutSignal {
  if (typeof value !== 'string') return { sequence: 0, actions: [] };
  const match = signalPattern.exec(value);
  if (!match) return { sequence: 0, actions: [] };
  const sequence = Number(match[1]);
  if (!Number.isSafeInteger(sequence) || sequence < 0) return { sequence: 0, actions: [] };
  return {
    sequence,
    actions: [...match[2]]
      .map((code) => codeActions[code])
      .filter((action): action is PlayerShortcutAction => Boolean(action)),
  };
}

export function formatPlayerShortcutSignal(
  sequence: number,
  actions: readonly PlayerShortcutAction[],
): string {
  const value = Number.isSafeInteger(sequence) && sequence > 0 ? sequence : 0;
  const codes = actions
    .slice(-SHORTCUT_SIGNAL_HISTORY_LIMIT)
    .map((action) => actionCodes[action])
    .join('');
  return `${value}:${codes}`;
}
