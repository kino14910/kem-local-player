import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COLUMN_META,
  DEFAULT_COLUMN_ORDER,
  MENU_COLUMN_IDS,
  clampColumnWidth,
  columnTextValues,
  fitColumnWidth,
  formatDuration,
  moveColumnId,
} from '../src/playlist-table.ts';

const track = (overrides = {}) => ({
  id: 'track-1',
  name: '01 Song.mp3',
  title: 'Song',
  artist: 'Artist',
  album: 'Album',
  duration: 200,
  url: 'blob:track-1',
  lyrics: [],
  ...overrides,
});

test('default column order covers every playlist column once', () => {
  assert.deepEqual(DEFAULT_COLUMN_ORDER, [
    'select',
    'index',
    'cover',
    'title',
    'album',
    'artist',
    'duration',
  ]);
  assert.deepEqual(MENU_COLUMN_IDS, ['index', 'cover', 'title', 'album', 'artist', 'duration']);
  assert.ok(!MENU_COLUMN_IDS.includes('select'));
  assert.equal(COLUMN_META.title.hideable, false, 'the title column must stay visible');
  assert.equal(COLUMN_META.select.fixedWidth, true);
});

test('moving a column keeps the other columns in place', () => {
  const order = ['select', 'index', 'cover', 'title', 'album', 'artist', 'duration'];
  assert.deepEqual(moveColumnId(order, 'artist', 'title'), [
    'select', 'index', 'cover', 'artist', 'title', 'album', 'duration',
  ]);
  assert.deepEqual(moveColumnId(order, 'index', 'album'), [
    'select', 'cover', 'title', 'album', 'index', 'artist', 'duration',
  ]);
  assert.deepEqual(moveColumnId(order, 'title', 'title'), order);
  assert.deepEqual(moveColumnId(order, 'select', 'album'), order, 'the selection column stays pinned');
  assert.deepEqual(moveColumnId(order, 'missing', 'album'), order);
});

test('column widths are clamped to their configured range', () => {
  assert.equal(clampColumnWidth('title', 10), COLUMN_META.title.minWidth);
  assert.equal(clampColumnWidth('title', 5000), COLUMN_META.title.maxWidth);
  assert.equal(clampColumnWidth('title', 300.4), 300);
  assert.equal(clampColumnWidth('album', Number.NaN), 120);
});

test('auto-fit sizes a column to its widest text plus padding', () => {
  const measure = (text) => text.length * 10;
  const fitted = fitColumnWidth('album', ['专辑', '一个很长很长的专辑名称'], measure);
  assert.equal(fitColumnWidth('album', ['专辑', '一个很长很长的专辑名称'], measure), 11 * 10 + 26 + 14);
  assert.ok(fitted <= COLUMN_META.album.maxWidth);
  assert.equal(fitColumnWidth('duration', ['00'], measure), COLUMN_META.duration.minWidth);
});

test('auto-fit reads the whole library including the header label', () => {
  const tracks = [track({ title: 'A', album: '', artist: 'B' })];
  assert.deepEqual(columnTextValues('album', tracks), ['专辑', '—']);
  assert.deepEqual(columnTextValues('title', tracks), ['标题', 'A']);
  assert.deepEqual(columnTextValues('index', tracks), ['#', '1']);
  assert.deepEqual(columnTextValues('select', tracks), []);
});

test('durations render like the previous playlist', () => {
  assert.equal(formatDuration(0), '--:--');
  assert.equal(formatDuration(59), '0:59');
  assert.equal(formatDuration(3599), '59:59');
  assert.equal(formatDuration(3600), '1:00:00');
  assert.equal(formatDuration(Number.NaN), '--:--');
});
