import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectDroppedFolders } from '../src/client/features/music-directories/music-directory-drop.ts';
import { createService } from './player-fixture.mjs';

function fileEntry(name, { content = 'audio', lastModified = 1_700_000_000_000, error } = {}) {
  return {
    isFile: true,
    isDirectory: false,
    name,
    file(resolve, reject) {
      if (error) {
        reject(error);
        return;
      }
      resolve(new File([content], name, { type: 'audio/mpeg', lastModified }));
    },
  };
}

function directoryEntry(name, children, { error, batchSize = 100 } = {}) {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader() {
      let offset = 0;
      return {
        readEntries(resolve, reject) {
          if (error) {
            reject(error);
            return;
          }
          const batch = children.slice(offset, offset + batchSize);
          offset += batch.length;
          resolve(batch);
        },
      };
    },
  };
}

function dropItem(entry) {
  return { kind: 'file', webkitGetAsEntry: () => entry };
}

function dropTransfer(entries, extraItems = []) {
  return { items: [...entries.map(dropItem), ...extraItems], files: [] };
}

function namedError(name, message = 'failed') {
  const error = new Error(message);
  error.name = name;
  return error;
}

/** Node has no blob URLs; keep the mapping so revocations can be asserted. */
function stubBlobUrls() {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const revoked = [];
  URL.createObjectURL = (value) =>
    value instanceof File ? `blob:${value.webkitRelativePath || value.name}` : 'blob:cover';
  URL.revokeObjectURL = (url) => revoked.push(url);
  return {
    revoked,
    restore() {
      if (originalCreate === undefined) delete URL.createObjectURL;
      else URL.createObjectURL = originalCreate;
      if (originalRevoke === undefined) delete URL.revokeObjectURL;
      else URL.revokeObjectURL = originalRevoke;
    },
  };
}

test('reads one dropped folder recursively with relative paths', async () => {
  const drop = await collectDroppedFolders(
    dropTransfer([
      directoryEntry(
        'Music',
        [
          fileEntry('01.mp3'),
          directoryEntry('Live', [fileEntry('02.flac')], { batchSize: 1 }),
        ],
        { batchSize: 1 },
      ),
    ]),
  );

  assert.equal(drop.folders.length, 1);
  assert.equal(drop.folders[0].name, 'Music');
  assert.deepEqual(
    drop.folders[0].files.map((file) => file.webkitRelativePath),
    ['Music/01.mp3', 'Music/Live/02.flac'],
  );
  assert.deepEqual(drop.rejectedFiles, []);
  assert.deepEqual(drop.failures, []);
  assert.deepEqual(drop.emptyFolders, []);
  assert.equal(drop.unresolved, 0);
});

test('keeps every dropped folder as its own import root', async () => {
  const drop = await collectDroppedFolders(
    dropTransfer([
      directoryEntry('Rock', [fileEntry('a.mp3')]),
      directoryEntry('Jazz', [fileEntry('b.mp3'), fileEntry('c.mp3')]),
    ]),
  );

  assert.deepEqual(
    drop.folders.map((folder) => ({
      name: folder.name,
      paths: folder.files.map((file) => file.webkitRelativePath),
    })),
    [
      { name: 'Rock', paths: ['Rock/a.mp3'] },
      { name: 'Jazz', paths: ['Jazz/b.mp3', 'Jazz/c.mp3'] },
    ],
  );
});

test('rejects plain files and keeps valid folders in a mixed drop', async () => {
  const drop = await collectDroppedFolders(
    dropTransfer([fileEntry('notes.txt'), directoryEntry('Music', [fileEntry('01.mp3')])]),
  );

  assert.deepEqual(drop.rejectedFiles, ['notes.txt']);
  assert.equal(drop.folders.length, 1);
  assert.equal(drop.folders[0].name, 'Music');
});

test('reports folders that cannot be opened without dropping the rest', async () => {
  const drop = await collectDroppedFolders(
    dropTransfer([
      directoryEntry('Private', [], { error: namedError('NotAllowedError') }),
      directoryEntry('Music', [fileEntry('01.mp3')]),
    ]),
  );

  assert.equal(drop.folders.length, 1);
  assert.equal(drop.folders[0].name, 'Music');
  assert.deepEqual(drop.failures, [{ path: 'Private', reason: '没有访问权限' }]);
});

test('keeps readable files when a nested folder fails', async () => {
  const drop = await collectDroppedFolders(
    dropTransfer([
      directoryEntry('Music', [
        fileEntry('01.mp3'),
        directoryEntry('Broken', [], { error: namedError('NotFoundError') }),
        directoryEntry('Live', [fileEntry('02.mp3')]),
      ]),
    ]),
  );

  assert.deepEqual(
    drop.folders[0].files.map((file) => file.webkitRelativePath),
    ['Music/01.mp3', 'Music/Live/02.mp3'],
  );
  assert.deepEqual(drop.failures, [{ path: 'Music/Broken', reason: '目录不存在或已被移动' }]);
});

test('records files that cannot be read and continues with the rest', async () => {
  const drop = await collectDroppedFolders(
    dropTransfer([
      directoryEntry('Music', [
        fileEntry('broken.mp3', { error: namedError('Error', 'NotReadableError') }),
        fileEntry('ok.mp3'),
      ]),
    ]),
  );

  assert.deepEqual(
    drop.folders[0].files.map((file) => file.webkitRelativePath),
    ['Music/ok.mp3'],
  );
  assert.deepEqual(drop.failures, [{ path: 'Music/broken.mp3', reason: 'NotReadableError' }]);
});

test('reports empty folders and unresolved items', async () => {
  const drop = await collectDroppedFolders(
    dropTransfer(
      [directoryEntry('Empty', [])],
      [
        { kind: 'file', webkitGetAsEntry: () => null },
        { kind: 'string', webkitGetAsEntry: () => null },
      ],
    ),
  );

  assert.deepEqual(drop.folders, []);
  assert.deepEqual(drop.emptyFolders, ['Empty']);
  assert.equal(drop.unresolved, 1);
});

test('collected folders import through the shared directory pipeline', async (t) => {
  const blobs = stubBlobUrls();
  t.after(() => blobs.restore());
  const { service } = createService();

  const first = await collectDroppedFolders(
    dropTransfer([directoryEntry('Music', [fileEntry('01.mp3'), fileEntry('02.mp3')])]),
  );
  const results = await service.addMusicDirectory(
    first.folders.flatMap((folder) => folder.files),
  );

  assert.equal(results[0].status, 'added');
  assert.equal(results[0].name, 'Music');
  assert.equal(service.getState().tracks.length, 2);
  assert.equal(service.getState().musicDirectories[0].status, 'ready');

  const again = await collectDroppedFolders(
    dropTransfer([directoryEntry('music', [fileEntry('01.mp3'), fileEntry('02.mp3')])]),
  );
  const duplicate = await service.addMusicDirectory(
    again.folders.flatMap((folder) => folder.files),
  );

  assert.equal(duplicate[0].status, 'duplicate');
  assert.equal(service.getState().musicDirectories.length, 1);
  assert.equal(service.getState().tracks.length, 2);
});
