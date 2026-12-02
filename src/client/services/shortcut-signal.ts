import {
  parsePlayerShortcutSignal,
  type PlayerShortcutAction,
} from '../../shared/shortcut-signal.ts';

/** Player surface needed to replay shortcut signals. */
export interface ShortcutSignalPlayer {
  previous(): void | Promise<void>;
  next(): void | Promise<void>;
}

export interface ShortcutSignalRuntime {
  /**
   * Apply one host signal. The first observation only establishes a baseline,
   * so a restart never replays commands that predate this client instance.
   */
  apply(value: string | undefined): void;
  dispose(): void;
}

export function createShortcutSignal(player: ShortcutSignalPlayer): ShortcutSignalRuntime {
  let initialized = false;
  let lastSequence = 0;
  let disposed = false;

  function run(action: PlayerShortcutAction) {
    try {
      const result = action === 'previous' ? player.previous() : player.next();
      void Promise.resolve(result).catch((error) => {
        console.warn(`播放快捷键动作失败：${action}`, error);
      });
    } catch (error) {
      console.warn(`播放快捷键动作失败：${action}`, error);
    }
  }

  return {
    apply(value) {
      if (disposed || value === undefined) return;
      const { sequence, actions } = parsePlayerShortcutSignal(value);
      if (!initialized) {
        initialized = true;
        lastSequence = sequence;
        return;
      }
      if (sequence <= lastSequence) {
        // A reset backend may restart its counter; follow it without replaying.
        if (sequence < lastSequence) lastSequence = sequence;
        return;
      }
      const windowStart = Math.max(0, sequence - actions.length);
      if (lastSequence < windowStart) {
        // More commands arrived than the payload retains; act on the newest.
        const newest = actions.at(-1);
        if (newest) run(newest);
      } else {
        const first = lastSequence - windowStart;
        for (let index = first; index < actions.length; index += 1) run(actions[index]);
      }
      lastSequence = sequence;
    },
    dispose() {
      disposed = true;
    },
  };
}
