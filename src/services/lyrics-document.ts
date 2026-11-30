import type {
  LyricLine,
  LyricWord,
  LyricsDocument,
} from '../../packages/plugin-api/src/index.ts';
import { LyricsDocumentError } from './errors.ts';

/** Refuse pathological payloads before they reach the UI. */
export const MAX_LYRICS_LINES = 20_000;
export const MAX_WORDS_PER_LINE = 2_000;

type Dict = Record<string, unknown>;

function fail(path: string, reason: string): never {
  throw new LyricsDocumentError('INVALID_ARGUMENT', `Invalid lyrics document at ${path}: ${reason}`, {
    details: { path },
  });
}

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(path, 'expected a finite number');
  }
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'expected a string');
  return value;
}

/**
 * Validate and freeze a provider result.
 *
 * Rules (all times in seconds):
 * - `version` must be `1`, `timed` must be a boolean, `lines` an array.
 * - Timed documents: `at` is finite and non-decreasing; optional `end` is
 *   `>= at` and not beyond the next line; words are ordered, start at or after
 *   the line and end at or before the line/next line boundary.
 * - Untimed documents: every `at` is `0`, and `end`/`words` are not allowed.
 * - Empty `text` is allowed (instrumental gaps); text is preserved verbatim.
 * - Malformed input throws {@link LyricsDocumentError} instead of being
 *   partially repaired, so a broken provider cannot silently distort a song.
 */
export function normalizeLyricsDocument(input: unknown): LyricsDocument {
  if (!isDict(input)) fail('$', 'expected an object');

  if (input.version !== 1) {
    throw new LyricsDocumentError(
      'VERSION_MISMATCH',
      `Unsupported lyrics document version: ${JSON.stringify(input.version)}`,
      { details: { version: String(input.version) } },
    );
  }
  if (typeof input.timed !== 'boolean') fail('$.timed', 'expected a boolean');

  const timed = input.timed;
  const offsetSeconds = finite(input.offsetSeconds, '$.offsetSeconds');
  const lines = input.lines;
  if (!Array.isArray(lines)) fail('$.lines', 'expected an array');
  if (lines.length > MAX_LYRICS_LINES) {
    throw new LyricsDocumentError(
      'RESOURCE_EXHAUSTED',
      `Lyrics document has ${lines.length} lines; the limit is ${MAX_LYRICS_LINES}.`,
      { details: { limit: MAX_LYRICS_LINES } },
    );
  }

  const normalized: LyricLine[] = [];
  let previousAt = Number.NEGATIVE_INFINITY;

  lines.forEach((raw, index) => {
    const path = `$.lines[${index}]`;
    if (!isDict(raw)) fail(path, 'expected an object');

    const at = finite(raw.at, `${path}.at`);
    if (timed) {
      if (at < previousAt) fail(`${path}.at`, 'lines must be ordered by at');
      previousAt = at;
    } else if (at !== 0) {
      fail(`${path}.at`, 'untimed lyrics must use at = 0 for every line');
    }

    let end: number | undefined;
    if (raw.end !== undefined) {
      if (!timed) fail(`${path}.end`, 'untimed lyrics cannot carry end times');
      end = finite(raw.end, `${path}.end`);
      if (end < at) fail(`${path}.end`, 'end must not be smaller than at');
    }

    const next = lines[index + 1];
    const nextAt = timed && isDict(next) ? finite(next.at, `$.lines[${index + 1}].at`) : undefined;
    if (end !== undefined && nextAt !== undefined && end > nextAt) {
      fail(`${path}.end`, 'end must not exceed the next line');
    }

    let words: LyricWord[] | undefined;
    if (raw.words !== undefined) {
      if (!timed) fail(`${path}.words`, 'untimed lyrics cannot carry word timings');
      if (!Array.isArray(raw.words)) fail(`${path}.words`, 'expected an array');
      if (raw.words.length > MAX_WORDS_PER_LINE) {
        throw new LyricsDocumentError(
          'RESOURCE_EXHAUSTED',
          `Line ${index} has ${raw.words.length} words; the limit is ${MAX_WORDS_PER_LINE}.`,
          { details: { limit: MAX_WORDS_PER_LINE } },
        );
      }
      const limit = end ?? nextAt ?? Number.POSITIVE_INFINITY;
      let previousWordAt = Number.NEGATIVE_INFINITY;
      words = raw.words.map((rawWord, wordIndex) => {
        const wordPath = `${path}.words[${wordIndex}]`;
        if (!isDict(rawWord)) fail(wordPath, 'expected an object');
        const wordAt = finite(rawWord.at, `${wordPath}.at`);
        const wordEnd = finite(rawWord.end, `${wordPath}.end`);
        if (wordEnd < wordAt) fail(`${wordPath}.end`, 'end must not be smaller than at');
        if (wordAt < at) fail(`${wordPath}.at`, 'word must not start before its line');
        if (wordAt < previousWordAt) fail(`${wordPath}.at`, 'words must be ordered by at');
        if (wordEnd > limit) fail(`${wordPath}.end`, 'word must not end after its line');
        previousWordAt = wordAt;
        return Object.freeze({ at: wordAt, end: wordEnd, text: text(rawWord.text, `${wordPath}.text`) });
      });
      Object.freeze(words);
    }

    normalized.push(
      Object.freeze({
        at,
        ...(end === undefined ? {} : { end }),
        text: text(raw.text, `${path}.text`),
        ...(words === undefined ? {} : { words: Object.freeze(words) }),
      }),
    );
  });

  const language = input.language === undefined ? undefined : text(input.language, '$.language');
  const sourceId = input.sourceId === undefined ? undefined : text(input.sourceId, '$.sourceId');

  return Object.freeze({
    version: 1 as const,
    timed,
    lines: Object.freeze(normalized),
    offsetSeconds,
    ...(language === undefined ? {} : { language }),
    ...(sourceId === undefined ? {} : { sourceId }),
  });
}
