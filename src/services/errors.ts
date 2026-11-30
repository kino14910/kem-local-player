import type { JsonValue, PluginApiError } from '../../packages/plugin-api/src/index.ts';

export interface ServiceErrorOptions {
  readonly retryable?: boolean;
  readonly details?: JsonValue;
}

/**
 * Rejection used by the client services. `code` matches {@link PluginApiError}
 * so consumers branch on the code instead of importing internal classes.
 */
export class ServiceError extends Error implements PluginApiError {
  readonly code: PluginApiError['code'];
  readonly retryable: boolean;
  readonly details?: JsonValue;

  constructor(code: PluginApiError['code'], message: string, options: ServiceErrorOptions = {}) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

/** Player API rejection (kept as its own class for Phase 1 compatibility). */
export class PlayerApiError extends ServiceError {
  override readonly name = 'PlayerApiError';
}

/** Invalid `LyricsDocument` returned by a provider. */
export class LyricsDocumentError extends ServiceError {
  override readonly name = 'LyricsDocumentError';
}

/** Invalid `TrackSourceHandle` or reader misuse. */
export class LibrarySourceError extends ServiceError {
  override readonly name = 'LibrarySourceError';
}
