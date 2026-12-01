export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | { [key: string]: JsonValue };

export type Unsubscribe = () => void;

export interface PluginApiError {
  code:
    | 'PERMISSION_DENIED'
    | 'NOT_FOUND'
    | 'INVALID_ARGUMENT'
    | 'VERSION_MISMATCH'
    | 'DEPENDENCY_UNAVAILABLE'
    | 'PLUGIN_INACTIVE'
    | 'RESOURCE_EXHAUSTED'
    | 'AUDIO_UNAVAILABLE'
    | 'INTERNAL_ERROR';
  message: string;
  retryable: boolean;
  details?: JsonValue;
}

export interface Subscription<T> {
  readonly id: string;
  readonly closed: boolean;
  unsubscribe(): void;
}

/**
 * Structural subset of a Cordis context: an owner that can register a cleanup
 * callback and run it when the owning plugin Fiber unloads.
 *
 * The real `Context` satisfies it. Services accept it as an optional `scope` so
 * subscriptions, providers and readers are released together with the plugin
 * that created them, instead of waiting for the providing plugin to unload.
 *
 * This is lifetime management, not isolation: a scope carries no permissions.
 */
export interface PlayerEffectScope {
  effect(setup: () => unknown): unknown;
}
