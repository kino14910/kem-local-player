/**
 * Reference lyrics consumer for the Local Player services (Phase 2).
 *
 * It registers an `.lrc` provider, resolves lyrics through `LyricsService` and
 * reads authorized sources through `LibrarySourceApi`. Only public types from
 * `packages/plugin-api` are imported — never `src/core` or `src/player-store.ts`.
 */
import type {
  LibrarySourceApi,
  LyricsDocument,
  LyricLine,
  LyricsProvider,
  LyricsService,
  PlayerApi,
} from '../../packages/plugin-api/src/index.ts';

/** The subset of a Cordis context this plugin uses. */
export interface LyricsConsumerContext {
  readonly player: PlayerApi;
  readonly lyrics: LyricsService;
  readonly librarySource: LibrarySourceApi;
  effect(setup: () => unknown): unknown;
}

export const LRC_PROVIDER_ID = 'local-lyrics.lrc-sidecar';

/** Hard cap on one `.lrc` file: lyrics are small, corrupt files are not. */
const MAX_LRC_BYTES = 256 * 1024;
const CHUNK_BYTES = 64 * 1024;

const TIMESTAMP = /\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
const OFFSET = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
const METADATA = /^\[(ti|ar|al|by|re|ve|length):/i;
const META_TAG = /^\[[a-z]+:.*\]$/i;

/**
 * Minimal LRC reader: line timestamps, several stamps per line, `[offset:]`
 * and plain-text fallback. It lives in the consumer on purpose — the player
 * must not know lyric formats.
 */
export function parseLrc(source: string): LyricsDocument | null {
  const rows = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  let offsetMs = 0;
  const timed: LyricLine[] = [];
  const plain: string[] = [];

  for (const row of rows) {
    const line = row.trim();
    if (!line) continue;
    const offset = OFFSET.exec(line);
    if (offset) {
      offsetMs = Number(offset[1]);
      continue;
    }
    if (METADATA.test(line)) continue;

    const stamps = [...line.matchAll(TIMESTAMP)];
    const text = line.replace(TIMESTAMP, '').trim();
    if (!stamps.length) {
      if (!META_TAG.test(line)) plain.push(line);
      continue;
    }
    for (const stamp of stamps) {
      const minutes = Number(stamp[1]);
      const seconds = Number(stamp[2]);
      const fraction = stamp[3] ? Number(`0.${stamp[3]}`) : 0;
      timed.push({ at: minutes * 60 + seconds + fraction, text });
    }
  }

  if (timed.length) {
    timed.sort((left, right) => left.at - right.at);
    return { version: 1, timed: true, lines: timed, offsetSeconds: offsetMs / 1000 };
  }
  if (!plain.length) return null;
  return {
    version: 1,
    timed: false,
    lines: plain.map((text) => ({ at: 0, text })),
    offsetSeconds: 0,
  };
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/** Read at most `limit` bytes in chunks; the reader is always closed. */
export async function readText(
  librarySource: LibrarySourceApi,
  handle: Parameters<LibrarySourceApi['open']>[0],
  limit = MAX_LRC_BYTES,
): Promise<string> {
  const reader = await librarySource.open(handle);
  try {
    const size = await reader.size();
    const end = Math.min(size, limit);
    const chunks: Uint8Array[] = [];
    let offset = 0;
    while (offset < end) {
      const chunk = await reader.read(offset, Math.min(CHUNK_BYTES, end - offset));
      if (!chunk.byteLength) break;
      chunks.push(chunk);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(concat(chunks));
  } finally {
    reader.close();
  }
}

/**
 * Same-directory `.lrc` provider. Priority 10 beats the player's embedded
 * SYLT provider (0); return `null` to fall through when there is no sidecar.
 */
export function createLrcProvider(librarySource: LibrarySourceApi): LyricsProvider {
  return {
    id: LRC_PROVIDER_ID,
    priority: 10,
    timeoutMs: 2_000,
    async get({ lyricsSource }) {
      if (!lyricsSource) return null;
      return parseLrc(await readText(librarySource, lyricsSource));
    },
  };
}

export default {
  // Cordis keeps this plugin loaded only while all three services exist.
  inject: ['player', 'lyrics', 'librarySource'],

  apply(ctx: LyricsConsumerContext) {
    ctx.lyrics.register(createLrcProvider(ctx.librarySource), { scope: ctx });

    const load = async (trackId: string) => {
      const document = await ctx.lyrics.getForTrack({ trackId });
      if (!document) {
        console.info(`[lyrics-consumer] ${trackId}: no lyrics`);
        return;
      }
      console.info(
        `[lyrics-consumer] ${trackId}: ${document.lines.length} lines ` +
          `(timed=${document.timed}, source=${document.sourceId ?? 'unknown'})`,
      );
    };

    ctx.player.subscribe({
      events: ['track.changed'],
      scope: ctx,
      listener: (event) => {
        if (event.type !== 'track.changed' || !event.track) return;
        void load(event.track.id).catch(() => {});
      },
    });

    // Demonstrate authorized byte access without loading the whole file.
    void (async () => {
      const snapshot = await ctx.player.getSnapshot();
      const trackId = snapshot.currentTrack?.id;
      if (!trackId) return;
      const sources = await ctx.player.getTrackSources({ trackId });
      if (!sources.audio) return;
      const reader = await ctx.librarySource.open(sources.audio, { scope: ctx });
      console.info(`[lyrics-consumer] audio bytes: ${await reader.size()}`);
      reader.close();
    })().catch(() => {});
  },
};
