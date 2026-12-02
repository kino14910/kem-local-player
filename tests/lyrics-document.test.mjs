import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_LYRICS_LINES,
  MAX_WORDS_PER_LINE,
  normalizeLyricsDocument,
} from '../src/client/services/lyrics-document.ts';
import { LyricsDocumentError } from '../src/client/services/errors.ts';

function doc(overrides = {}) {
  return {
    version: 1,
    timed: true,
    offsetSeconds: 0,
    lines: [
      { at: 0, text: 'first' },
      { at: 2.5, text: 'second' },
    ],
    ...overrides,
  };
}

function code(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof LyricsDocumentError, `expected LyricsDocumentError, got ${error}`);
    return error.code;
  }
  assert.fail('expected a rejection');
}

test('accepts line-timed LRC style lyrics and freezes the result', () => {
  const normalized = normalizeLyricsDocument(doc({ sourceId: 'test' }));
  assert.equal(normalized.version, 1);
  assert.equal(normalized.timed, true);
  assert.deepEqual(normalized.lines, [
    { at: 0, text: 'first' },
    { at: 2.5, text: 'second' },
  ]);
  assert.equal(normalized.sourceId, 'test');
  assert.equal(Object.isFrozen(normalized), true);
  assert.equal(Object.isFrozen(normalized.lines), true);
  assert.equal(Object.isFrozen(normalized.lines[0]), true);
});

test('accepts word-timed SYLT style lyrics within the line window', () => {
  const normalized = normalizeLyricsDocument(
    doc({
      lines: [
        {
          at: 1,
          end: 3,
          text: 'hello world',
          words: [
            { at: 1, end: 2, text: 'hello' },
            { at: 2, end: 3, text: 'world' },
          ],
        },
        { at: 3, text: 'next' },
      ],
    }),
  );
  assert.equal(normalized.lines[0].words.length, 2);
  assert.deepEqual(normalized.lines[0].words[0], { at: 1, end: 2, text: 'hello' });
  assert.equal(Object.isFrozen(normalized.lines[0].words[0]), true);
});

test('accepts plain text without inventing a timeline', () => {
  const normalized = normalizeLyricsDocument({
    version: 1,
    timed: false,
    offsetSeconds: 0,
    lines: [{ at: 0, text: 'line one' }, { at: 0, text: '' }, { at: 0, text: 'line three' }],
  });
  assert.equal(normalized.timed, false);
  assert.equal(normalized.lines.length, 3);
  assert.ok(normalized.lines.every((line) => line.at === 0));
});

test('accepts an empty document and a negative global offset', () => {
  assert.deepEqual(normalizeLyricsDocument(doc({ lines: [], offsetSeconds: -1.25 })), {
    version: 1,
    timed: true,
    lines: [],
    offsetSeconds: -1.25,
  });
});

test('rejects unsupported versions and missing discriminators', () => {
  assert.equal(code(() => normalizeLyricsDocument(doc({ version: 2 }))), 'VERSION_MISMATCH');
  // A document without a usable version cannot be trusted at all.
  assert.equal(code(() => normalizeLyricsDocument({ lines: [], offsetSeconds: 0 })), 'VERSION_MISMATCH');
  assert.equal(code(() => normalizeLyricsDocument(doc({ timed: 'yes' }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ offsetSeconds: 0, lines: undefined }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ offsetSeconds: 0, timed: false, lines: [{ at: 1, text: 'x' }] }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(null)), 'INVALID_ARGUMENT');
});

test('rejects non-finite times instead of guessing', () => {
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [{ at: Number.NaN, text: 'x' }] }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [{ at: 0, text: 'x' }, { at: Number.POSITIVE_INFINITY, text: 'y' }] }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [{ at: '0', text: 'x' }] }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ offsetSeconds: Number.NaN }))), 'INVALID_ARGUMENT');
});

test('rejects out-of-order lines and impossible end times', () => {
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [{ at: 3, text: 'a' }, { at: 1, text: 'b' }] }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [{ at: 5, end: 4, text: 'a' }] }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [{ at: 1, end: 9, text: 'a' }, { at: 2, text: 'b' }] }))), 'INVALID_ARGUMENT');
});

test('validates word ordering and word/line boundaries', () => {
  const unordered = doc({
    lines: [{ at: 0, end: 4, text: 'a b', words: [
      { at: 2, end: 2.5, text: 'b' },
      { at: 1, end: 1.5, text: 'a' },
    ] }],
  });
  assert.equal(code(() => normalizeLyricsDocument(unordered)), 'INVALID_ARGUMENT');

  const beforeLine = doc({
    lines: [{ at: 5, end: 6, text: 'a', words: [{ at: 4, end: 5, text: 'a' }] }],
  });
  assert.equal(code(() => normalizeLyricsDocument(beforeLine)), 'INVALID_ARGUMENT');

  const pastLine = doc({ lines: [{ at: 0, end: 1, text: 'a', words: [{ at: 0.5, end: 2, text: 'a' }] }] });
  assert.equal(code(() => normalizeLyricsDocument(pastLine)), 'INVALID_ARGUMENT');

  const inverted = doc({ lines: [{ at: 0, end: 4, text: 'a', words: [{ at: 1, end: 0.5, text: 'a' }] }] });
  assert.equal(code(() => normalizeLyricsDocument(inverted)), 'INVALID_ARGUMENT');

  const untimedWords = doc({ timed: false, lines: [{ at: 0, text: 'a', words: [{ at: 0, end: 1, text: 'a' }] }] });
  assert.equal(code(() => normalizeLyricsDocument(untimedWords)), 'INVALID_ARGUMENT');
});

test('caps pathological payloads', () => {
  const many = {
    version: 1,
    timed: true,
    offsetSeconds: 0,
    lines: Array.from({ length: MAX_LYRICS_LINES + 1 }, (_, index) => ({ at: index, text: 'x' })),
  };
  assert.equal(code(() => normalizeLyricsDocument(many)), 'RESOURCE_EXHAUSTED');

  const words = {
    version: 1,
    timed: true,
    offsetSeconds: 0,
    lines: [{
      at: 0,
      text: 'x',
      words: Array.from({ length: MAX_WORDS_PER_LINE + 1 }, () => ({ at: 0, end: 0, text: 'x' })),
    }],
  };
  assert.equal(code(() => normalizeLyricsDocument(words)), 'RESOURCE_EXHAUSTED');
});

test('rejects malformed line and word fields', () => {
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [null] }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [{ at: 0 }] }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [{ at: 0, text: 'x', words: 'nope' }] }))), 'INVALID_ARGUMENT');
  assert.equal(code(() => normalizeLyricsDocument(doc({ lines: [{ at: 0, text: 'x', words: [{ at: 0, end: 1 }] }] }))), 'INVALID_ARGUMENT');
});
