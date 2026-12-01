import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './transaction.ts';

export const SCHEMA_VERSION = 2;

const schema = `
CREATE TABLE library_sources (
  id INTEGER PRIMARY KEY,
  root_path_key TEXT NOT NULL UNIQUE,
  root_path TEXT NOT NULL,
  display_name TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE albums (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  album_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE artists (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE tracks (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES library_sources(id) ON DELETE CASCADE,
  path_key TEXT NOT NULL UNIQUE,
  relative_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
  mtime_ms INTEGER NOT NULL CHECK(mtime_ms >= 0),
  content_hash TEXT,
  title TEXT NOT NULL,
  artist_text TEXT NOT NULL,
  album_id INTEGER REFERENCES albums(id) ON DELETE SET NULL,
  duration_ms INTEGER NOT NULL CHECK(duration_ms >= 0),
  cover_blob BLOB,
  cover_mime TEXT,
  lyrics_json TEXT,
  status TEXT NOT NULL CHECK(status IN ('available', 'missing', 'error')),
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(source_id, relative_path)
);

CREATE INDEX tracks_source_path ON tracks(source_id, relative_path);
CREATE INDEX tracks_album ON tracks(album_id);
CREATE INDEX tracks_status ON tracks(status);

CREATE TABLE track_artists (
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK(position >= 0),
  PRIMARY KEY(track_id, artist_id),
  UNIQUE(track_id, position)
);

CREATE INDEX track_artists_artist ON track_artists(artist_id, track_id);

CREATE TABLE playlists (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('library', 'user')),
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX one_library_playlist ON playlists(kind) WHERE kind = 'library';

CREATE TABLE playlist_items (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position >= 0),
  added_at INTEGER NOT NULL,
  PRIMARY KEY(playlist_id, position),
  UNIQUE(playlist_id, track_id)
);

CREATE INDEX playlist_items_track ON playlist_items(track_id);

CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  volume REAL NOT NULL CHECK(volume BETWEEN 0 AND 1),
  fade_enabled INTEGER NOT NULL CHECK(fade_enabled IN (0, 1)),
  unmute_volume REAL NOT NULL CHECK(unmute_volume > 0 AND unmute_volume <= 1),
  updated_at INTEGER NOT NULL
);

INSERT INTO settings (id, volume, fade_enabled, unmute_volume, updated_at)
VALUES (1, 0.8, 1, 0.8, 0);
`;

export function migrateDatabase(db: DatabaseSync): void {
  transaction(db, () => {
    const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version > SCHEMA_VERSION) {
      throw new Error(`Database schema ${version} is newer than supported schema ${SCHEMA_VERSION}`);
    }
    if (version === SCHEMA_VERSION) return;

    if (version === 0) db.exec(schema);
    else {
      db.exec('ALTER TABLE tracks ADD COLUMN lyrics_json TEXT');
      db.exec('ALTER TABLE tracks DROP COLUMN lrc_path');
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
}
