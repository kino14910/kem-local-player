import { writable } from 'svelte/store';
import type { FooterAction, FooterActionPatch, FooterActionsApi } from '@kem/plugin-api';

export interface FooterActionsRuntime {
  readonly api: FooterActionsApi;
  /** Store view used by PlayerFooter; same entries as `api`. */
  subscribe(listener: (actions: readonly FooterAction[]) => void): () => void;
  /** Drop every contribution; used when the player plugin unloads. */
  dispose(): void;
}

interface Entry {
  action: FooterAction;
  sequence: number;
}

/** Cordis service name consumers declare with `inject: ['footerActions']`. */
export const FOOTER_ACTIONS_SERVICE_NAME = 'footerActions';

export function createFooterActions(): FooterActionsRuntime {
  const state = writable<readonly FooterAction[]>([]);
  const entries = new Map<string, Entry>();
  const subscriptions = new Set<() => void>();
  let sequence = 0;
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error('Footer actions service is inactive');
  }

  function publish() {
    state.set(
      [...entries.values()]
        .sort((left, right) => {
          const delta =
            (left.action.order ?? 0) - (right.action.order ?? 0);
          return delta || left.sequence - right.sequence;
        })
        .filter(({ action }) => action.visible !== false)
        .map(({ action }) => action),
    );
  }

  function register(
    action: FooterAction,
    options?: Parameters<FooterActionsApi['register']>[1],
  ): () => void {
    assertActive();
    validate(action);
    if (entries.has(action.id))
      throw new Error(`Duplicate footer action: ${action.id}`);
    const entry: Entry = { action: { ...action }, sequence: ++sequence };
    entries.set(action.id, entry);
    let active = true;
    const unregister = () => {
      if (!active) return;
      active = false;
      if (entries.get(action.id) === entry) {
        entries.delete(action.id);
        publish();
      }
    };
    if (options?.scope) {
      try {
        options.scope.effect(() => unregister);
      } catch (error) {
        unregister();
        throw error;
      }
    }
    publish();
    return unregister;
  }

  function update(id: string, patch: FooterActionPatch) {
    assertActive();
    const entry = entries.get(id);
    if (!entry) throw new Error(`Unknown footer action: ${id}`);
    const next = { ...entry.action, ...patch, id };
    validate(next);
    entry.action = next;
    publish();
  }

  function get(id: string) {
    assertActive();
    return entries.get(id)?.action;
  }

  const api: FooterActionsApi = {
    subscribe(listener) {
      assertActive();
      const unsubscribe = state.subscribe(listener);
      if (disposed) {
        unsubscribe();
        return () => {};
      }
      subscriptions.add(unsubscribe);
      return () => {
        if (subscriptions.delete(unsubscribe)) unsubscribe();
      };
    },
    register,
    update,
    get,
  };

  return {
    api,
    subscribe: state.subscribe,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const unsubscribe of subscriptions) unsubscribe();
      subscriptions.clear();
      entries.clear();
      state.set([]);
    },
  };
}

function validate(action: FooterAction) {
  if (!action || typeof action !== 'object')
    throw new Error('无效的 PlayerFooter 按钮');
  if (
    typeof action.id !== 'string' ||
    !action.id.trim() ||
    action.id.length > 64
  )
    throw new Error('PlayerFooter 按钮需要 1-64 个字符的 id');
  if (typeof action.label !== 'string' || !action.label.trim())
    throw new Error(`PlayerFooter 按钮 ${action.id} 需要 label`);
  if (typeof action.onClick !== 'function')
    throw new Error(`PlayerFooter 按钮 ${action.id} 需要 onClick`);
  if (
    !action.icon ||
    (typeof action.icon !== 'function' && typeof action.icon !== 'object')
  )
    throw new Error(`PlayerFooter 按钮 ${action.id} 需要 icon`);
  for (const key of ['disabled', 'visible', 'pressed'] as const)
    if (action[key] !== undefined && typeof action[key] !== 'boolean')
      throw new Error(`PlayerFooter 按钮 ${action.id} 的 ${key} 必须是布尔值`);
  if (action.order !== undefined && !Number.isFinite(action.order))
    throw new Error(`PlayerFooter 按钮 ${action.id} 的 order 无效`);
}
