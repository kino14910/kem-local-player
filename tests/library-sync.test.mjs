import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { registerLibrarySync } from '../host/library-sync.ts';
import { createLibrarySync } from '../src/services/library-sync.ts';
import {
  LIBRARY_SYNC_BATCH_PATHS,
  LIBRARY_SYNC_KEY,
  LIBRARY_SYNC_VALUE_LIMIT,
  batchLibrarySyncPaths,
  formatLibrarySync,
  parseLibrarySync,
} from '../src/shared/library-sync.ts';

test('the manifest hides the sync command while allowing client writes', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  assert.deepEqual(manifest.kem.configuration[LIBRARY_SYNC_KEY], {
    type: 'string',
    default: '',
    clientControlled: true,
    title: '曲库同步指令',
    description: '客户端删除本地文件后写入的内部同步值，请勿手动修改',
  });
});

test('library sync commands round-trip absolute paths and reject malformed values', () => {
  const value = formatLibrarySync('cmd-1', ['C:\\Music\\a.mp3', 'C:\\Music\\a.mp3']);
  assert.deepEqual(parseLibrarySync(value), {
    id: 'cmd-1',
    paths: ['C:\\Music\\a.mp3'],
  });

  for (const input of [
    '',
    'not-json',
    '[]',
    formatLibrarySync('', ['C:\\a.mp3']),
    formatLibrarySync('cmd', []),
    JSON.stringify({ id: 'cmd', paths: [1] }),
    'x'.repeat(LIBRARY_SYNC_VALUE_LIMIT + 1),
  ]) {
    assert.equal(parseLibrarySync(input), null);
  }
});

test('library sync batches stay below the setting limit and keep order', () => {
  const paths = Array.from({ length: 120 }, (_, index) => `C:\\Music\\Album\\${index} - Song.mp3`);
  const batches = batchLibrarySyncPaths([...paths, paths[0]]);
  assert.ok(batches.length > 1);
  assert.deepEqual(batches.flat(), paths);
  assert.ok(batches.every((batch) => batch.length <= LIBRARY_SYNC_BATCH_PATHS));
  for (const batch of batches) {
    const value = formatLibrarySync('batch', batch);
    assert.ok(value.length <= LIBRARY_SYNC_VALUE_LIMIT);
    assert.deepEqual(parseLibrarySync(value)?.paths, batch);
  }
  assert.deepEqual(batchLibrarySyncPaths(['', 'C:\\a.mp3', 'C:\\a.mp3']), [['C:\\a.mp3']]);
});

test('the renderer writes each batch through the hidden setting in order', async () => {
  const written = [];
  const desktop = {
    async setSetting(key, value) {
      written.push({ key, value });
    },
  };
  const sync = createLibrarySync(desktop);
  const paths = Array.from({ length: 60 }, (_, index) => `C:\\Music\\${index}.flac`);
  await sync.notifyRemoved(paths);

  assert.ok(written.length > 1);
  assert.ok(written.every(({ key }) => key === LIBRARY_SYNC_KEY));
  assert.deepEqual(
    written.flatMap(({ value }) => parseLibrarySync(value)?.paths ?? []),
    paths,
  );
});

test('the host applies only new commands and stops after the owner unloads', async () => {
  const listeners = new Set();
  const initial = formatLibrarySync('initial', ['C:\\Music\\old.mp3']);
  const configuration = {
    value: initial,
    get() {
      return this.value;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const removed = [];
  const cleanups = [];
  registerLibrarySync(
    {
      configuration,
      effect(setup) {
        cleanups.push(setup());
      },
    },
    {
      async removeTracksByPaths(paths) {
        removed.push(paths);
        return paths.length;
      },
    },
  );

  const emit = async (value) => {
    configuration.value = value;
    for (const listener of [...listeners]) listener({ key: LIBRARY_SYNC_KEY, value });
    await tick();
  };

  await emit(initial);
  assert.deepEqual(removed, []);
  await emit(formatLibrarySync('second', ['C:\\Music\\a.mp3', 'C:\\Music\\b.mp3']));
  assert.deepEqual(removed, [['C:\\Music\\a.mp3', 'C:\\Music\\b.mp3']]);
  await emit(formatLibrarySync('broken', []));
  assert.equal(removed.length, 1);

  for (const cleanup of cleanups.reverse()) await cleanup();
  await emit(formatLibrarySync('third', ['C:\\Music\\c.mp3']));
  assert.equal(removed.length, 1);
});
