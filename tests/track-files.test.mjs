import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTrackFiles } from '../src/client/services/track-files.ts';

function track(id, path) {
  const file = new File(['bytes'], `${id}.mp3`, { type: 'audio/mpeg' });
  if (path) Object.defineProperty(file, 'path', { value: path });
  return { id, title: `Title ${id}`, file };
}

function desktop(files) {
  return { setSetting: async () => {}, files };
}

test('file actions are unavailable without the host bridge', async () => {
  const runtime = createTrackFiles(undefined);
  assert.equal(runtime.available, false);
  await assert.rejects(runtime.reveal(track('a', '/music/a.mp3')), {
    code: 'UNAVAILABLE',
  });
  const result = await runtime.trash([track('a', '/music/a.mp3')]);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.failures.map((failure) => failure.code), ['UNAVAILABLE']);
});

test('reveal resolves the granted file and reports host failures', async () => {
  const revealed = [];
  const runtime = createTrackFiles(
    desktop({
      pathFor: (file) => file.path ?? '',
      async reveal(path) {
        revealed.push(path);
        return path.endsWith('missing.mp3')
          ? { path, ok: false, code: 'NOT_FOUND' }
          : { path, ok: true };
      },
      async trash() {
        return [];
      },
    }),
  );

  await runtime.reveal(track('ok', '/music/ok.mp3'));
  assert.deepEqual(revealed, ['/music/ok.mp3']);
  await assert.rejects(runtime.reveal(track('missing', '/music/missing.mp3')), {
    code: 'NOT_FOUND',
    message: /文件不存在/,
  });
  await assert.rejects(runtime.reveal(track('synthetic')), { code: 'NO_PATH' });
});

test('trash maps host results and treats already missing files as removed', async () => {
  const calls = [];
  const runtime = createTrackFiles(
    desktop({
      pathFor: (file) => file.path ?? '',
      async reveal() {
        return { path: '', ok: true };
      },
      async trash(paths) {
        calls.push(paths);
        return paths.map((path) => {
          if (path.endsWith('missing.mp3'))
            return { path, ok: false, code: 'NOT_FOUND', missing: true };
          if (path.endsWith('locked.mp3'))
            return { path, ok: false, code: 'PERMISSION_DENIED' };
          return { path, ok: true };
        });
      },
    }),
  );

  const result = await runtime.trash([
    track('ok', '/music/ok.mp3'),
    track('missing', '/music/missing.mp3'),
    track('locked', '/music/locked.mp3'),
    track('synthetic'),
  ]);

  assert.deepEqual(calls, [['/music/ok.mp3', '/music/missing.mp3', '/music/locked.mp3']]);
  assert.deepEqual(result.removed.map((entry) => entry.id), ['ok', 'missing']);
  assert.deepEqual(result.missingIds, ['missing']);
  assert.deepEqual(result.paths, ['/music/ok.mp3', '/music/missing.mp3']);
  assert.deepEqual(
    result.failures.map((failure) => [failure.trackId, failure.code]),
    [
      ['synthetic', 'NO_PATH'],
      ['locked', 'PERMISSION_DENIED'],
    ],
  );
});

test('duplicate paths are trashed once and an IPC failure fails every target', async () => {
  const calls = [];
  let fail = false;
  const runtime = createTrackFiles(
    desktop({
      pathFor: (file) => file.path ?? '',
      async reveal() {
        return { path: '', ok: true };
      },
      async trash(paths) {
        calls.push(paths);
        if (fail) throw new Error('IPC closed');
        return paths.map((path) => ({ path, ok: true }));
      },
    }),
  );

  const shared = await runtime.trash([
    track('a', '/music/same.mp3'),
    track('b', '/music/same.mp3'),
  ]);
  assert.deepEqual(calls, [['/music/same.mp3']]);
  assert.deepEqual(shared.removed.map((entry) => entry.id), ['a', 'b']);

  fail = true;
  const failed = await runtime.trash([track('c', '/music/c.mp3')]);
  assert.deepEqual(failed.removed, []);
  assert.equal(failed.failures[0].message, 'IPC closed');
  assert.equal(failed.failures[0].code, 'FAILED');
});
