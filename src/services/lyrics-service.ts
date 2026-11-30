import type {
  LyricsDocument,
  LyricsProvider,
  LyricsService,
  PlayerApi,
  PlayerTrack,
  TrackSourceHandle,
} from '../../packages/plugin-api/src/index.ts';
import { ServiceError } from './errors.ts';
import { normalizeLyricsDocument } from './lyrics-document.ts';
import { registerService, type ServiceHost } from './register-service.ts';

/** Cordis service name consumers declare with `inject: ['lyrics']`. */
export const LYRICS_SERVICE_NAME = 'lyrics';

export const DEFAULT_PROVIDER_TIMEOUT_MS = 3_000;
export const DEFAULT_CACHE_SIZE = 32;

export interface LyricsProviderFailure {
  readonly providerId: string;
  readonly trackId: string;
  readonly error: unknown;
}

export interface LyricsServiceOptions {
  /** Player API used to resolve the track, its sources and queue revisions. */
  readonly player: Pick<PlayerApi, 'getSnapshot' | 'getTrack' | 'getTrackSources'>;
  /** Timeout used when a provider does not declare its own. `0` disables it. */
  readonly timeoutMs?: number;
  /** Cached documents kept in memory; `0` disables caching. */
  readonly cacheSize?: number;
  /** Diagnostics hook; defaults to `console.warn`. */
  readonly onProviderError?: (failure: LyricsProviderFailure) => void;
}

export interface LyricsServiceRuntime {
  readonly api: LyricsService;
  /** Invalidate the service, drop providers and cached documents. Idempotent. */
  dispose(): void;
}

interface ProviderEntry {
  readonly provider: LyricsProvider;
  readonly order: number;
}

interface CacheEntry {
  readonly providerRevision: number;
  /** Queue revision the document was produced for; a re-import invalidates it. */
  readonly queueRevision: number;
  readonly document: LyricsDocument;
}

/**
 * Lyrics service: provider registry plus one ordered lookup per track.
 *
 * Providers are queried sequentially, highest `priority` first and, for equal
 * priorities, in registration order. The first valid document wins; `null`,
 * a thrown error, an invalid document or a timeout moves on to the next
 * provider. Concurrent lookups for the same track share one in-flight query.
 */
export function createLyricsService(options: LyricsServiceOptions): LyricsServiceRuntime {
  const providers = new Map<string, ProviderEntry>();
  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<LyricsDocument | null>>();
  const cacheSize = Math.max(0, Math.trunc(options.cacheSize ?? DEFAULT_CACHE_SIZE));
  const defaultTimeout = options.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
  const report = options.onProviderError ?? defaultReport;
  let order = 0;
  let revision = 0;
  let disposed = false;

  const assertActive = () => {
    if (disposed) {
      throw new ServiceError(
        'PLUGIN_INACTIVE',
        'The lyrics service has been unloaded; drop this reference and inject "lyrics" again.',
      );
    }
  };

  /** Any provider change invalidates cached documents produced by the old set. */
  const bumpRevision = () => {
    revision += 1;
    cache.clear();
  };

  const api: LyricsService = {
    register: (provider, registerOptions) => {
      assertActive();
      validateProvider(provider);
      if (providers.has(provider.id)) {
        throw new ServiceError(
          'INVALID_ARGUMENT',
          `Lyrics provider "${provider.id}" is already registered.`,
          { details: { providerId: provider.id } },
        );
      }
      const entry: ProviderEntry = { provider, order: ++order };
      providers.set(provider.id, entry);
      bumpRevision();

      let closed = false;
      let release: (() => void) | undefined;
      const teardown = () => {
        if (closed) return;
        closed = true;
        if (providers.get(provider.id) === entry) {
          providers.delete(provider.id);
          bumpRevision();
        }
      };
      const dispose = () => {
        if (closed) return;
        teardown();
        release?.();
      };

      if (registerOptions?.scope) {
        try {
          const disposer = registerOptions.scope.effect(() => teardown);
          if (typeof disposer === 'function') release = disposer as () => void;
        } catch (error) {
          // A provider whose owner cannot track it must not stay registered.
          teardown();
          throw error;
        }
      }
      return dispose;
    },

    getForTrack: async (input) => {
      assertActive();
      const trackId = requireTrackId(input?.trackId);
      const track = await options.player.getTrack({ trackId });
      if (!track) {
        throw new ServiceError('NOT_FOUND', `Track "${trackId}" is not in the queue.`, {
          details: { trackId },
        });
      }
      assertActive();

      const cached = cache.get(trackId);
      const queueRevision = await options.player
        .getSnapshot()
        .then((snapshot) => snapshot.queueRevision);
      if (
        cached &&
        cached.providerRevision === revision &&
        cached.queueRevision === queueRevision
      ) {
        // Refresh LRU position without changing the keys it was built for.
        cache.delete(trackId);
        cache.set(trackId, cached);
        return cached.document;
      }

      // Snapshot the provider revision: a provider change during the query
      // must not let its result enter the cache.
      const atRevision = revision;
      const dedupeKey = `${atRevision}\u0000${queueRevision}\u0000${trackId}`;
      const pending = inFlight.get(dedupeKey);
      if (pending) return pending;

      const lookup = resolve(track, atRevision)
        .then((document) => {
          if (document && !disposed && revision === atRevision) {
            remember(trackId, atRevision, queueRevision, document);
          }
          return document;
        })
        .finally(() => inFlight.delete(dedupeKey));
      inFlight.set(dedupeKey, lookup);
      return lookup;
    },
  };

  async function resolve(
    track: PlayerTrack,
    atRevision: number,
  ): Promise<LyricsDocument | null> {
    let audio: TrackSourceHandle | undefined;
    let lyricsSource: TrackSourceHandle | undefined;
    try {
      const sources = await options.player.getTrackSources({ trackId: track.id });
      audio = sources.audio ?? undefined;
      lyricsSource = sources.lyricsSidecar ?? undefined;
    } catch (error) {
      // The track disappeared between lookups: treat it as having no sources.
      if (!(error instanceof ServiceError && error.code === 'NOT_FOUND')) throw error;
    }

    const ordered = [...providers.values()].sort(
      (left, right) =>
        right.provider.priority - left.provider.priority || left.order - right.order,
    );

    for (const { provider } of ordered) {
      if (disposed) return null;
      let document: LyricsDocument;
      try {
        const result = await withTimeout(
          provider.get({ track, source: audio, lyricsSource }),
          timeoutFor(provider),
        );
        if (!result) continue;
        document = normalizeLyricsDocument(result);
      } catch (error) {
        report({ providerId: provider.id, trackId: track.id, error });
        continue;
      }
      // Provenance is stamped by the service so consumers can attribute a
      // document without every provider having to do it.
      return document.sourceId
        ? document
        : Object.freeze({ ...document, sourceId: provider.id });
    }
    return null;
  }

  function remember(
    trackId: string,
    providerRevision: number,
    queueRevision: number,
    document: LyricsDocument,
  ) {
    if (cacheSize === 0) return;
    cache.delete(trackId);
    cache.set(trackId, { providerRevision, queueRevision, document });
    while (cache.size > cacheSize) {
      const oldest = cache.keys().next();
      if (oldest.done) break;
      cache.delete(oldest.value);
    }
  }

  function timeoutFor(provider: LyricsProvider): number {
    return provider.timeoutMs ?? defaultTimeout;
  }

  return {
    api,
    dispose() {
      if (disposed) return;
      disposed = true;
      providers.clear();
      cache.clear();
      inFlight.clear();
      bumpRevision();
    },
  };
}

function validateProvider(provider: LyricsProvider) {
  if (!provider || typeof provider !== 'object') {
    throw new ServiceError('INVALID_ARGUMENT', 'Lyrics provider must be an object.');
  }
  if (typeof provider.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(provider.id)) {
    throw new ServiceError(
      'INVALID_ARGUMENT',
      'Lyrics provider id must be 1-128 chars of [A-Za-z0-9._:-] and start alphanumeric.',
    );
  }
  if (typeof provider.priority !== 'number' || !Number.isFinite(provider.priority)) {
    throw new ServiceError('INVALID_ARGUMENT', 'Lyrics provider priority must be a finite number.');
  }
  if (provider.timeoutMs !== undefined) {
    if (typeof provider.timeoutMs !== 'number' || !Number.isFinite(provider.timeoutMs) || provider.timeoutMs < 0) {
      throw new ServiceError('INVALID_ARGUMENT', 'Lyrics provider timeoutMs must be a non-negative number.');
    }
  }
  if (typeof provider.get !== 'function') {
    throw new ServiceError('INVALID_ARGUMENT', 'Lyrics provider must implement get().');
  }
}

function requireTrackId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ServiceError('INVALID_ARGUMENT', 'trackId must be a non-empty string.');
  }
  return value;
}

function timeoutForMs(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  const timeout = timeoutForMs(ms);
  if (!timeout) return work;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new ServiceError('DEPENDENCY_UNAVAILABLE', `Lyrics provider timed out after ${timeout}ms.`, {
          retryable: true,
          details: { timeoutMs: timeout },
        }),
      );
    }, timeout);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function defaultReport({ providerId, trackId, error }: LyricsProviderFailure) {
  const reason = error instanceof Error ? error.message : String(error);
  console.warn(`[lyrics] provider "${providerId}" failed for ${trackId}: ${reason}`);
}

/** Publish the lyrics service; see {@link registerService} for the lifetime contract. */
export function registerLyricsService(host: ServiceHost, service: LyricsServiceRuntime): void {
  registerService(host, LYRICS_SERVICE_NAME, service);
}
