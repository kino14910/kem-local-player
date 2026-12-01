import type { Component } from 'svelte';
import type { PlayerEffectScope } from './common.ts';

/** Props every injected footer icon receives; matches the built-in icon size. */
export interface FooterActionIconProps {
  size?: number;
}

export interface FooterAction {
  /** Unique inside the footer; another plugin cannot reuse the same id. */
  readonly id: string;
  readonly icon: Component<FooterActionIconProps>;
  /** Accessible label and tooltip. */
  readonly label: string;
  readonly onClick: () => void | Promise<void>;
  readonly disabled?: boolean;
  readonly visible?: boolean;
  /** Renders the button as a toggled control (`aria-pressed`). */
  readonly pressed?: boolean;
  /** Lower values render first; equal values keep registration order. */
  readonly order?: number;
}

export type FooterActionPatch = Partial<Omit<FooterAction, 'id'>>;

/**
 * Public capability the player exposes to other client plugins.
 *
 * `register` returns an idempotent disposer. Pass `scope` to bind the button to
 * the caller's plugin Fiber; the player never needs to know plugin identities.
 */
export interface FooterActionsApi {
  subscribe(listener: (actions: readonly FooterAction[]) => void): () => void;
  register(
    action: FooterAction,
    options?: { readonly scope?: PlayerEffectScope },
  ): () => void;
  update(id: string, patch: FooterActionPatch): void;
  get(id: string): FooterAction | undefined;
}

