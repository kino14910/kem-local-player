import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openLibraryDatabase } from '../host/database/connection.ts';
import { migrateDatabase } from '../host/database/migrations.ts';
import { LibraryRepository } from '../host/database/repository.ts';
import { normalizePathKey } from '../host/library/paths.ts';

function trackInput(sourceId, overrides = {}) {
  const path = normalizePathKey(join(tmpdir(), 'Music', '01.wav'));
  return {
    sourceId,
    pathKey: path,
    relativePath: '01.wav',
    fileName: '01.wav',
    sizeBytes: 100,
    mtimeMs: 1000,
    title: 'Title',
    artistText: 'Artist',
    artistNames: ['Artist'],
    albumTitle: 'Album',
    durationMs: 1200,
    cover: null,
    coverMime: null,
    lyricsJson: '[]',
    errorMessage: null,
    ...overrides,
  };
}

test('repository persists sources, tracks, queue order and settings idempotently', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'kem-library-repo-'));
  const db = openLibraryDatabase(join(directory, 'library.sqlite3'));
  t.after(() => db.close());
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repository = new LibraryRepository(db);

  const sourceId = repository.upsertSource('c:\\music', 'C:\\Music', 'Music');
  assert.equal(repository.upsertSource('c:\\music', 'C:\\Music', 'Music'), sourceId);

  const first = repository.upsertTrack(trackInput(sourceId, { artistNames: ['Artist', 'artist'] }));
  assert.equal(first.created, true);
  assert.equal(first.changed, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM track_artists').get().count, 1);
  const repeated = repository.upsertTrack(trackInput(sourceId));
  assert.equal(repeated.id, first.id);
  assert.equal(repeated.created, false);
  assert.equal(repeated.changed, false);

  const changed = repository.upsertTrack(trackInput(sourceId, { title: 'Updated' }));
  assert.equal(changed.id, first.id);
  assert.equal(changed.created, false);
  assert.equal(changed.changed, true);

  const tracks = repository.listTracks();
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].title, 'Updated');
  assert.equal(tracks[0].artist, 'Artist');
  assert.equal(tracks[0].album, 'Album');
  assert.equal(tracks[0].duration, 1.2);

  const detail = repository.getTrack(first.id);
  assert.equal(detail?.sourceRoot, 'C:\\Music');
  assert.equal(detail?.status, 'available');

  assert.equal(repository.markMissing(sourceId, new Set()), 1);
  assert.equal(repository.getTrack(first.id)?.status, 'missing');
  assert.equal(repository.markMissing(sourceId, new Set()), 0);

  const settings = repository.updateSettings({ volume: 0.4, fadeEnabled: false });
  assert.deepEqual(settings, { volume: 0.4, fadeEnabled: false, unmuteVolume: 0.4 });
  assert.deepEqual(repository.getSettings(), settings);

  db.prepare('DELETE FROM library_sources WHERE id = ?').run(sourceId);
  assert.equal(repository.listTracks().length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tracks').get().count, 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');

  for (let run = 0; run < 3; run += 1) migrateDatabase(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM settings').get().count, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM playlists').get().count, 1);
});

test('migration replaces the legacy LRC path with the compatibility lyrics column', () => {
  const db = openLibraryDatabase(':memory:');
  try {
    const repository = new LibraryRepository(db);
    const sourceId = repository.upsertSource('c:\\music', 'C:\\Music', 'Music');
    const track = repository.upsertTrack(trackInput(sourceId));
    db.exec('ALTER TABLE tracks DROP COLUMN lyrics_json');
    db.exec('ALTER TABLE tracks ADD COLUMN lrc_path TEXT');
    db.prepare('UPDATE tracks SET lrc_path = ? WHERE id = ?').run('C:\\Music\\01.lrc', track.id);
    db.exec('PRAGMA user_version = 1');

    migrateDatabase(db);

    const columns = db.prepare('PRAGMA table_info(tracks)').all().map((column) => column.name);
    assert.equal(columns.includes('lyrics_json'), true);
    assert.equal(columns.includes('lrc_path'), false);
    assert.equal(repository.getTrack(track.id)?.title, 'Title');
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  } finally {
    db.close();
  }
});

test('migrations reject a database created by a newer plugin version', () => {
  const db = openLibraryDatabase(':memory:');
  try {
    db.exec('PRAGMA user_version = 3');
    assert.throws(() => migrateDatabase(db), /newer than supported schema/);
  } finally {
    db.close();
  }
});


test('deleting by canonical path removes only the matching rows and queue items', () => {
  const db = openLibraryDatabase(':memory:');
  try {
    const repository = new LibraryRepository(db);
    const root = join(tmpdir(), 'Music');
    const sourceId = repository.upsertSource(normalizePathKey(root), root, 'Music');
    const removedInput = trackInput(sourceId);
    const removed = repository.upsertTrack(removedInput);
    const kept = repository.upsertTrack(
      trackInput(sourceId, {
        pathKey: normalizePathKey(join(root, '02.wav')),
        relativePath: '02.wav',
        fileName: '02.wav',
      }),
    );

    assert.equal(repository.deleteTracksByPathKeys([removedInput.pathKey]), 1);
    assert.equal(repository.deleteTracksByPathKeys([removedInput.pathKey]), 0);
    assert.equal(repository.deleteTracksByPathKeys(['unknown']), 0);
    assert.equal(repository.getTrack(removed.id), null);
    assert.deepEqual(repository.listTracks().map((track) => track.id), [kept.id]);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM playlist_items').get().count,
      1,
    );
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM track_artists').get().count,
      1,
    );
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});

test('native SQLite preserves cover blobs and rolls back a batch on an ownership conflict', () => {
  const db = openLibraryDatabase(':memory:');
  try {
    const repository = new LibraryRepository(db);
    const root = join(tmpdir(), 'Music');
    const sourceId = repository.upsertSource(normalizePathKey(root), root, 'Music');
    const otherRoot = join(tmpdir(), 'Other');
    const otherId = repository.upsertSource(normalizePathKey(otherRoot), otherRoot, 'Other');
    const cover = Buffer.from([0, 1, 128, 255]);
    const input = trackInput(sourceId, { cover, coverMime: 'image/png' });
    const { id } = repository.upsertTrack(input);
    assert.deepEqual(repository.getTrack(id).cover, cover);
    assert.equal(repository.upsertTrack({ ...input, cover: Buffer.from(cover) }).changed, false);

    const newTrack = trackInput(otherId, {
      pathKey: normalizePathKey(join(otherRoot, '02.wav')),
      fileName: '02.wav',
      relativePath: '02.wav',
    });
    assert.throws(
      () => repository.upsertTracks([newTrack, trackInput(otherId)]),
      /belongs to another library source/,
    );
    assert.deepEqual(repository.listTracks().map((track) => track.id), [id]);
    assert.equal(repository.getTrack(id).sourceId, sourceId);
  } finally {
    db.close();
  }
});
