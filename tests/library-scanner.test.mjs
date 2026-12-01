import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openLibraryDatabase } from '../host/database/connection.ts';
import { LibraryRepository } from '../host/database/repository.ts';
import { LocalLibraryService } from '../host/library/service.ts';
import { syltFrame } from './sylt-fixture.mjs';

function wavFile(seconds = 1, sylt = []) {
  const sampleRate = 8000;
  const data = Buffer.alloc(sampleRate * seconds);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  if (!sylt.length) return Buffer.concat([header, data]);

  const body = syltFrame(sylt.map((text) => [text, 0]));
  const tagHeader = Buffer.alloc(10);
  tagHeader.write('ID3', 0, 'ascii');
  Buffer.from([4, 0, 0]).copy(tagHeader, 3);
  const size = body.length;
  Buffer.from([
    (size >>> 21) & 127,
    (size >>> 14) & 127,
    (size >>> 7) & 127,
    size & 127,
  ]).copy(tagHeader, 6);
  const tag = Buffer.concat([tagHeader, body]);
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.write('id3 ', 0, 'ascii');
  chunkHeader.writeUInt32LE(tag.length, 4);
  const tagged = Buffer.concat([
    header.subarray(0, 36),
    chunkHeader,
    tag,
    Buffer.alloc(tag.length & 1),
    header.subarray(36),
    data,
  ]);
  tagged.writeUInt32LE(tagged.length - 8, 4);
  return tagged;
}

async function manifest(paths) {
  const entries = [];
  for (const path of paths.sort()) {
    entries.push(`${path}:${createHash('sha256').update(await readFile(path)).digest('hex')}`);
  }
  return entries;
}

test('directory import is idempotent and never parses lyrics or changes source files', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'kem-library-scan-'));
  const root = join(directory, 'Music');
  const nested = join(root, 'A');
  await mkdir(nested, { recursive: true });
  const wavPath = join(nested, '01.wav');
  const lrcPath = join(nested, '01.lrc');
  const brokenPath = join(root, 'broken.mp3');
  await writeFile(wavPath, wavFile(3, ['第一行', '第二行']));
  await writeFile(lrcPath, '[00:00.10]不应读取的歌词\n');
  await writeFile(brokenPath, 'not audio');

  const sourcePaths = [wavPath, lrcPath, brokenPath];
  const before = await manifest(sourcePaths);
  const db = openLibraryDatabase(':memory:');
  const service = new LocalLibraryService(new LibraryRepository(db), { allowedRoots: [root], batchSize: 1 });
  t.after(async () => {
    await service.close();
    db.close();
    await rm(directory, { recursive: true, force: true });
  });

  const progress = [];
  const unsubscribe = service.onProgress((event) => progress.push(event.phase));
  const first = await (await service.addSource(root)).promise;
  unsubscribe();

  assert.equal(first.added, 2);
  assert.equal(first.updated, 0);
  assert.equal(first.unchanged, 0);
  assert.deepEqual(await manifest(sourcePaths), before);

  const tracks = await service.listTracks();
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0].title, '01');
  assert.equal(tracks[0].artist, '未知歌手');
  assert.equal(tracks[0].status, 'available');
  const detail = await service.getTrack(tracks[0].id);
  assert.equal('lyrics' in detail, false, 'lyrics belong to the lyrics plugin, not the host cache');
  assert.ok(progress.includes('scanning'));
  assert.ok(progress.includes('metadata'));
  assert.ok(progress.includes('writing'));
  assert.ok(progress.includes('done'));

  const repeated = await (await service.addSource(root)).promise;
  assert.equal(repeated.added, 0);
  assert.equal(repeated.updated, 0);
  assert.equal(repeated.unchanged, 2);
  assert.equal((await service.listTracks()).length, 2);

  await unlink(brokenPath);
  const afterDelete = await (await service.addSource(root)).promise;
  assert.equal(afterDelete.missing, 1);
  assert.equal((await service.listTracks()).find((track) => track.name === 'broken.mp3')?.status, 'missing');
  assert.deepEqual(await manifest([wavPath, lrcPath]), before.filter((entry) => !entry.startsWith(brokenPath)));
});

test('removing tracks by absolute path deletes rows but never touches files', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'kem-library-remove-'));
  const root = join(directory, 'Music');
  await mkdir(root, { recursive: true });
  const keptPath = join(root, '01.wav');
  const removedPath = join(root, '02.wav');
  await writeFile(keptPath, wavFile());
  await writeFile(removedPath, wavFile());

  const db = openLibraryDatabase(':memory:');
  const service = new LocalLibraryService(new LibraryRepository(db), {
    allowedRoots: [root],
  });
  t.after(async () => {
    await service.close();
    db.close();
    await rm(directory, { recursive: true, force: true });
  });

  await (await service.addSource(root)).promise;
  assert.equal((await service.listTracks()).length, 2);

  assert.equal(await service.removeTracksByPaths([removedPath]), 1);
  const remaining = await service.listTracks();
  assert.deepEqual(remaining.map((track) => track.name), ['01.wav']);
  assert.equal(await service.removeTracksByPaths([removedPath, 'relative.wav']), 0);
  assert.ok((await readFile(keptPath)).length > 0);
  assert.ok((await readFile(removedPath)).length > 0);
});

test('import rejects relative paths and settings validate their boundary', async () => {
  const db = openLibraryDatabase(':memory:');
  const service = new LocalLibraryService(new LibraryRepository(db));
  try {
    await assert.rejects((await service.addSource('relative/path')).promise, /absolute directory path/);
    await assert.rejects(service.updateSettings({ volume: 2 }), /Volume must be between/);
    await assert.rejects(service.updateSettings({ unmuteVolume: 0 }), /Unmute volume/);
  } finally {
    await service.close();
    db.close();
  }
});

test('cancelled imports keep committed batches and recover idempotently after restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'kem-library-cancel-'));
  const root = join(directory, 'Music');
  const databasePath = join(directory, 'library.sqlite3');
  await mkdir(root);
  const sourcePaths = [join(root, '01.wav'), join(root, '02.wav'), join(root, '03.wav')];
  for (const path of sourcePaths) await writeFile(path, wavFile());
  const before = await manifest(sourcePaths);
  let db = openLibraryDatabase(databasePath);
  let service = new LocalLibraryService(new LibraryRepository(db), {
    allowedRoots: [root],
    batchSize: 1,
    metadataConcurrency: 1,
  });
  t.after(async () => {
    await service.close();
    if (db.isOpen) db.close();
    await rm(directory, { recursive: true, force: true });
  });

  const unsubscribe = service.onProgress((event) => {
    if (event.phase === 'writing' && event.processed >= 1) {
      void service.cancelImport(event.jobId);
    }
  });
  const job = await service.addSource(root);
  await assert.rejects(job.promise, (error) => error?.name === 'AbortError');
  unsubscribe();
  assert.equal((await service.listTracks()).length, 1);

  await service.close();
  db.close();
  db = openLibraryDatabase(databasePath);
  service = new LocalLibraryService(new LibraryRepository(db), { allowedRoots: [root], batchSize: 1 });
  const recovered = await (await service.addSource(root)).promise;
  assert.equal(recovered.added, 2);
  assert.equal(recovered.unchanged, 1);
  assert.equal((await service.listTracks()).length, 3);
  assert.deepEqual(await manifest(sourcePaths), before);
});


test('Host imports require an allowed root and serialize repeated scans without adopting siblings', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'kem-library-roots-'));
  const root = join(directory, 'Music');
  const album = join(root, 'Album');
  const sibling = join(directory, 'MusicOther');
  await mkdir(album, { recursive: true });
  await mkdir(sibling);
  await writeFile(join(album, '01.wav'), wavFile());
  const db = openLibraryDatabase(':memory:');
  const repository = new LibraryRepository(db);
  const disabled = new LocalLibraryService(repository);
  const service = new LocalLibraryService(repository, { allowedRoots: [root] });
  t.after(async () => {
    await Promise.all([service.close(), disabled.close()]);
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  await assert.rejects((await disabled.addSource(root)).promise, /allowedRoots/);
  await assert.rejects((await service.addSource(sibling)).promise, /allowedRoots/);
  assert.deepEqual(repository.listSources(), []);

  const first = await service.addSource(album);
  const repeated = await service.addSource(album);
  const parent = await service.addSource(root);
  const [initial, rescan] = await Promise.all([first.promise, repeated.promise]);
  assert.equal(rescan.sourceId, initial.sourceId);
  assert.equal(initial.added, 1);
  assert.equal(rescan.unchanged, 1);
  await assert.rejects(parent.promise, /overlaps/);
  assert.equal(repository.listSources().length, 1);
});

test('a cancellation at the write or finalization boundary cannot change tracks', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'kem-library-boundary-'));
  const file = join(root, '01.wav');
  await writeFile(file, wavFile());
  const db = openLibraryDatabase(':memory:');
  const service = new LocalLibraryService(new LibraryRepository(db), { allowedRoots: [root] });
  t.after(async () => {
    await service.close();
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  const cancelAt = (phase) => service.onProgress((event) => {
    if (event.phase === phase) void service.cancelImport(event.jobId);
  });
  const stopWriting = cancelAt('writing');
  await assert.rejects((await service.addSource(root)).promise, { name: 'AbortError' });
  stopWriting();
  assert.deepEqual(await service.listTracks(), []);

  await (await service.addSource(root)).promise;
  await unlink(file);
  const stopFinalizing = cancelAt('finalizing');
  await assert.rejects((await service.addSource(root)).promise, { name: 'AbortError' });
  stopFinalizing();
  assert.equal((await service.listTracks())[0].status, 'available');
});
