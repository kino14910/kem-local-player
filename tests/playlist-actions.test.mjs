import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  rangeIds,
  resolveContextTargets,
  selectionRecord,
} from '../src/client/features/library/playlist-actions.ts';

test('a right-click targets its own row and multi-select mode shows no menu', () => {
  assert.deepEqual(
    resolveContextTargets({ selectionMode: false, targetId: 'c' }).ids,
    ['c'],
  );
  assert.deepEqual(resolveContextTargets({ selectionMode: true, targetId: 'c' }).ids, []);
});

test('shift ranges follow table order in either direction', () => {
  const order = ['a', 'b', 'c', 'd'];
  assert.deepEqual(rangeIds(order, 'b', 'd'), ['b', 'c', 'd']);
  assert.deepEqual(rangeIds(order, 'd', 'b'), ['b', 'c', 'd']);
  assert.deepEqual(rangeIds(order, 'c', 'c'), ['c']);
  assert.deepEqual(rangeIds(order, null, 'c'), ['c']);
  assert.deepEqual(rangeIds(order, 'missing', 'c'), ['c']);
});

test('selection records keep one entry per id', () => {
  assert.deepEqual(selectionRecord(['a', 'b', 'a']), { a: true, b: true });
  assert.deepEqual(selectionRecord([]), {});
});
