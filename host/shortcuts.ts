import {
  formatPlayerShortcutSignal,
  parsePlayerShortcutSignal,
  SHORTCUT_SIGNAL_HISTORY_LIMIT,
  SHORTCUT_SIGNAL_KEY,
  type PlayerShortcutAction,
} from '../src/shared/shortcut-signal.ts';

export interface PlayerShortcutContribution {
  id: string;
  title: string;
  description?: string;
  defaultAccelerator?: string;
  defaultGlobalAccelerator?: string;
  onTrigger?: () => void | Promise<void>;
}

export interface PlayerShortcutService {
  register(contribution: PlayerShortcutContribution): () => void;
}

export interface PlayerConfigurationService {
  get(key: string): string | number | boolean | undefined;
  update(key: string, value: string | number | boolean): Promise<void>;
  onChange?(
    listener: (change: { key: string; value: string | number | boolean }) => void,
  ): () => void;
}

/** Subset of a KEM Host plugin context used by the shortcut bridge. */
export interface PlayerShortcutHost {
  inject?(deps: string[], callback: (ctx: PlayerShortcutHost) => void): unknown;
  effect?(setup: () => () => void | Promise<void>): unknown;
  shortcuts?: PlayerShortcutService;
  configuration?: PlayerConfigurationService;
}

interface PlayerShortcutDeclaration {
  id: string;
  title: string;
  description: string;
  action: PlayerShortcutAction;
  defaultAccelerator: string;
  defaultGlobalAccelerator: string;
}

export const playerShortcutDeclarations: readonly PlayerShortcutDeclaration[] = [
  {
    id: 'previous-track',
    title: '上一首',
    description: '切换到上一首歌曲',
    action: 'previous',
    defaultAccelerator: 'Ctrl+Shift+Left',
    defaultGlobalAccelerator: 'Alt+Shift+Left',
  },
  {
    id: 'next-track',
    title: '下一首',
    description: '切换到下一首歌曲',
    action: 'next',
    defaultAccelerator: 'Ctrl+Shift+Right',
    defaultGlobalAccelerator: 'Alt+Shift+Right',
  },
];

/**
 * Declares the player shortcuts through KEM's kernel registry, which owns
 * conflict detection, persistence, the settings UI, and Electron global
 * registration. Each trigger is forwarded to the renderer through the hidden
 * signal setting.
 *
 * Services are injected optionally so a Host without the shortcut kernel can
 * still provide the library.
 */
export function registerPlayerShortcuts(ctx: PlayerShortcutHost): void {
  if (typeof ctx.inject !== 'function') {
    if (ctx.shortcuts && ctx.configuration) attachPlayerShortcuts(ctx);
    return;
  }
  ctx.inject(['shortcuts', 'configuration'], (scope) => attachPlayerShortcuts(scope));
}

function attachPlayerShortcuts(ctx: PlayerShortcutHost): void {
  const shortcuts = ctx.shortcuts;
  const configuration = ctx.configuration;
  if (!shortcuts || !configuration) return;

  const stored = parsePlayerShortcutSignal(configuration.get(SHORTCUT_SIGNAL_KEY));
  let sequence = stored.sequence;
  let actions = [...stored.actions];
  let writing: Promise<void> = Promise.resolve();
  let closed = false;

  const signal = (action: PlayerShortcutAction): Promise<void> => {
    if (closed) return Promise.resolve();
    const write = writing
      .then(async () => {
        if (closed) return;
        const nextSequence = sequence + 1;
        const nextActions = [...actions, action].slice(-SHORTCUT_SIGNAL_HISTORY_LIMIT);
        await configuration.update(
          SHORTCUT_SIGNAL_KEY,
          formatPlayerShortcutSignal(nextSequence, nextActions),
        );
        sequence = nextSequence;
        actions = nextActions;
      })
      .catch((error) => {
        console.warn(`无法发送播放快捷键指令：${action}`, error);
      });
    writing = write;
    return write;
  };

  for (const declaration of playerShortcutDeclarations) {
    shortcuts.register({
      id: declaration.id,
      title: declaration.title,
      description: declaration.description,
      defaultAccelerator: declaration.defaultAccelerator,
      defaultGlobalAccelerator: declaration.defaultGlobalAccelerator,
      onTrigger: () => signal(declaration.action),
    });
  }

  ctx.effect?.(() => () => {
    closed = true;
  });
}
