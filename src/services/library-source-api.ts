import type {
  LibrarySourceApi,
  TrackSourceHandle,
  TrackSourceReader,
} from '../../packages/plugin-api/src/index.ts';
import { LibrarySourceError, ServiceError } from './errors.ts';
import { registerService, type ServiceHost } from './register-service.ts';

/** Cordis service name consumers declare with `inject: ['librarySource']`. */
export const LIBRARY_SOURCE_SERVICE_NAME = 'librarySource';

/** Upper bound for one `read()` call; providers stream in chunks. */
export const MAX_READ_BYTES = 8 * 1024 * 1024;

const HANDLE = /^(audio|lyrics-sidecar):([A-Za-z0-9_-]{1,128})$/;

/** Resolves a handle against the imported library; `null` when not available. */
export interface LibrarySourceResolver {
  resolve(trackId: string, kind: TrackSourceHandle['kind']): Blob | null;
}

export interface LibrarySourceRuntime {
  readonly api: LibrarySourceApi;
  /** Close every reader this service handed out, then invalidate. Idempotent. */
  dispose(): void;
}

/**
 * Authorized byte access for client plugins.
 *
 * The resolver is the only authority: a handle can address a track that is in
 * the imported library, and nothing else. Paths never appear here, so `../`,
 * absolute paths and separators cannot be expressed at all — a handle that does
 * not match `(audio|lyrics-sidecar):<trackId>` is rejected before any lookup.
 */
export function createLibrarySourceApi(resolver: LibrarySourceResolver): LibrarySourceRuntime {
  const readers = new Set<BlobSourceReader>();
  let disposed = false;

  const assertActive = () => {
    if (disposed) {
      throw new ServiceError(
        'PLUGIN_INACTIVE',
        'The library source service has been unloaded; drop this reference and inject "librarySource" again.',
      );
    }
  };

  const api: LibrarySourceApi = {
    async open(handle, options) {
      assertActive();
      const parsed = parseHandle(handle);
      const blob = resolver.resolve(parsed.trackId, parsed.kind);
      if (!blob) {
        throw new LibrarySourceError(
          'NOT_FOUND',
          `No authorized ${parsed.kind} source for track "${parsed.trackId}".`,
          { details: { handleId: (handle as TrackSourceHandle).id } },
        );
      }
      const reader = new BlobSourceReader(blob, () => readers.delete(reader));
      readers.add(reader);
      if (options?.scope) {
        try {
          options.scope.effect(() => () => reader.close());
        } catch (error) {
          // A reader nobody can close must not outlive the failed registration.
          reader.close();
          throw error;
        }
      }
      return reader;
    },
  };

  return {
    api,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const reader of [...readers]) reader.close();
      readers.clear();
    },
  };
}

interface ParsedHandle {
  readonly trackId: string;
  readonly kind: TrackSourceHandle['kind'];
}

function parseHandle(handle: unknown): ParsedHandle {
  if (!handle || typeof handle !== 'object') {
    throw new LibrarySourceError('INVALID_ARGUMENT', 'Track source handle must be an object.');
  }
  const { id, kind } = handle as Partial<TrackSourceHandle>;
  if (kind !== 'audio' && kind !== 'lyrics-sidecar') {
    throw new LibrarySourceError('INVALID_ARGUMENT', 'Unknown track source kind.');
  }
  if (typeof id !== 'string') {
    throw new LibrarySourceError('INVALID_ARGUMENT', 'Track source handle id must be a string.');
  }
  const match = HANDLE.exec(id);
  if (!match || match[1] !== kind) {
    throw new LibrarySourceError('INVALID_ARGUMENT', `Malformed track source handle: ${id}`, {
      details: { handleId: id },
    });
  }
  return { kind, trackId: match[2] };
}

class BlobSourceReader implements TrackSourceReader {
  private blob: Blob | null;
  private closed = false;
  private readonly release: () => void;

  constructor(blob: Blob, release: () => void) {
    this.blob = blob;
    this.release = release;
  }

  async size(): Promise<number> {
    return this.current().size;
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    const blob = this.current();
    const start = requireOffset(offset);
    const count = requireLength(length);
    if (count > MAX_READ_BYTES) {
      throw new LibrarySourceError(
        'RESOURCE_EXHAUSTED',
        `read() is limited to ${MAX_READ_BYTES} bytes per call.`,
        { details: { length: count, limit: MAX_READ_BYTES } },
      );
    }
    if (count === 0 || start >= blob.size) return new Uint8Array(0);
    const end = Math.min(start + count, blob.size);
    try {
      return new Uint8Array(await blob.slice(start, end).arrayBuffer());
    } catch (error) {
      throw new LibrarySourceError('INTERNAL_ERROR', 'Failed to read track source bytes.', {
        retryable: true,
        details: { message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.blob = null;
    this.release();
  }

  private current(): Blob {
    if (this.closed || !this.blob) {
      throw new LibrarySourceError('PLUGIN_INACTIVE', 'This track source reader is closed.', {
        details: { reason: 'closed' },
      });
    }
    return this.blob;
  }
}

function requireOffset(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new LibrarySourceError('INVALID_ARGUMENT', 'offset must be a non-negative finite number.');
  }
  return Math.trunc(value);
}

function requireLength(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new LibrarySourceError('INVALID_ARGUMENT', 'length must be a non-negative finite number.');
  }
  return Math.trunc(value);
}

/** Publish the source service; see {@link registerService} for the lifetime contract. */
export function registerLibrarySourceService(
  host: ServiceHost,
  service: LibrarySourceRuntime,
): void {
  registerService(host, LIBRARY_SOURCE_SERVICE_NAME, service);
}
