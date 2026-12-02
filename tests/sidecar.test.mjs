import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findSidecar, indexSidecars } from '../src/client/core/sidecar.ts';

function file(path) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  // `indexSidecars` only looks at names; content is irrelevant here.
  return { file: new File([path], name), relativePath: path };
}

function pick(paths, audio) {
  return findSidecar(indexSidecars(paths.map(file)), audio)?.name;
}

test('pairs an audio file with a same-directory lyric file', () => {
  assert.equal(pick(['Music/A/01.flac', 'Music/A/01.lrc'], 'Music/A/01.flac'), '01.lrc');
  assert.equal(pick(['Music/A/song.mp3', 'Music/A/song.lrc'], 'Music/A/song.mp3'), 'song.lrc');
});

test('matches the extension case-insensitively', () => {
  assert.equal(pick(['Music/A/01.FLAC', 'Music/A/01.LRC'], 'Music/A/01.FLAC'), '01.LRC');
  assert.equal(pick(['Music/A/01.flac', 'Music/A/01.Lrc'], 'Music/A/01.flac'), '01.Lrc');
});

test('prefers an exact-case file when several candidates exist', () => {
  assert.equal(pick(['Music/A/01.flac', 'Music/A/01.LRC', 'Music/A/01.lrc'], 'Music/A/01.flac'), '01.lrc');
  assert.equal(pick(['Music/A/01.flac', 'Music/A/01.LRC'], 'Music/A/01.flac'), '01.LRC');
});

test('never crosses directories or matches by prefix', () => {
  assert.equal(pick(['Music/B/01.flac', 'Music/A/01.lrc'], 'Music/B/01.flac'), undefined);
  assert.equal(pick(['Music/A/01-remix.flac', 'Music/A/01.lrc'], 'Music/A/01-remix.flac'), undefined);
  assert.equal(pick(['Music/A/01.flac', 'Music/A/01.lrc'], 'Music/A/01-remix.flac'), undefined);
  assert.equal(pick(['01.flac', 'A/01.lrc'], '01.flac'), undefined);
});

test('ignores non-lyric files and normalizes unicode names', () => {
  assert.equal(pick(['Music/A/01.flac', 'Music/A/01.txt'], 'Music/A/01.flac'), undefined);
  assert.equal(pick(['Music/A/e\u0301.flac', 'Music/A/\u00e9.lrc'], 'Music/A/e\u0301.flac'), '\u00e9.lrc');
});

test('two encodings of one song may share a lyric file', () => {
  const index = indexSidecars([
    file('Music/A/song.flac'),
    file('Music/A/song.mp3'),
    file('Music/A/song.lrc'),
  ]);
  assert.equal(findSidecar(index, 'Music/A/song.flac').name, 'song.lrc');
  assert.equal(findSidecar(index, 'Music/A/song.mp3').name, 'song.lrc');
});
