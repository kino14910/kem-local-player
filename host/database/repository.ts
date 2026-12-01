import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './transaction.ts';
import type { PlayerSettings, TrackStatus, TrackSummary } from '../../src/shared/library-protocol.ts';
import { normalizeTextKey } from '../library/paths.ts';

export interface TrackUpsert {
  sourceId: number;
  pathKey: string;
  relativePath: string;
  fileName: string;
  sizeBytes: number;
  mtimeMs: number;
  title: string;
  artistText: string;
  artistNames: string[];
  albumTitle: string;
  durationMs: number;
  cover: Buffer | null;
  coverMime: string | null;
  lyricsJson: string | null;
  errorMessage: string | null;
}

export interface TrackRecord {
  id: number;
  sourceId: number;
  sourceRoot: string;
  pathKey: string;
  relativePath: string;
  fileName: string;
  sizeBytes: number;
  mtimeMs: number;
  title: string;
  artistText: string;
  album: string;
  albumId: number | null;
  durationMs: number;
  cover: Buffer | null;
  coverMime: string | null;
  lyricsJson: string | null;
  status: TrackStatus;
  errorMessage: string | null;
}

export interface TrackWriteResult {
  id: number;
  changed: boolean;
  created: boolean;
}

interface ExistingTrackRow {
  id: number;
  source_id: number;
  path_key: string;
  relative_path: string;
  file_name: string;
  size_bytes: number;
  mtime_ms: number;
  title: string;
  artist_text: string;
  album_id: number | null;
  duration_ms: number;
  cover_blob: Uint8Array | null;
  cover_mime: string | null;
  lyrics_json: string | null;
  status: TrackStatus;
  error_message: string | null;
}

function sameBuffer(left: Uint8Array | null, right: Buffer | null): boolean {
  if (left === null || right === null) return left === right;
  return right.equals(left);
}

export class LibraryRepository {
  private readonly db: DatabaseSync;
  private readonly libraryPlaylistId: number;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.libraryPlaylistId = transaction(db, () => this.ensureLibraryPlaylist());
  }

  private ensureLibraryPlaylist(): number {
    const existing = this.db
      .prepare("SELECT id FROM playlists WHERE kind = 'library' LIMIT 1")
      .get() as { id: number } | undefined;
    if (existing) return existing.id;

    const now = Date.now();
    const result = this.db
      .prepare("INSERT INTO playlists (kind, name, created_at, updated_at) VALUES ('library', '播放列表', ?, ?)")
      .run(now, now);
    return Number(result.lastInsertRowid);
  }

  listSources(): Array<{ root_path_key: string; root_path: string }> {
    return this.db.prepare('SELECT root_path_key, root_path FROM library_sources').all() as Array<{
      root_path_key: string;
      root_path: string;
    }>;
  }

  upsertSource(rootPathKey: string, rootPath: string, displayName: string): number {
    return transaction(this.db, () => {
      const existing = this.db
        .prepare('SELECT id FROM library_sources WHERE root_path_key = ?')
        .get(rootPathKey) as { id: number } | undefined;
      const now = Date.now();
      if (existing) {
        this.db
          .prepare('UPDATE library_sources SET root_path = ?, display_name = ?, updated_at = ? WHERE id = ?')
          .run(rootPath, displayName, now, existing.id);
        return existing.id;
      }

      const max = this.db
        .prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM library_sources')
        .get() as { next_order: number };
      const result = this.db
        .prepare(`
          INSERT INTO library_sources
            (root_path_key, root_path, display_name, sort_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `)
        .run(rootPathKey, rootPath, displayName, max.next_order, now, now);
      return Number(result.lastInsertRowid);
    });
  }

  private upsertAlbum(title: string): number | null {
    if (!title) return null;
    const key = normalizeTextKey(title);
    const existing = this.db.prepare('SELECT id FROM albums WHERE album_key = ?').get(key) as
      | { id: number }
      | undefined;
    if (existing) return existing.id;
    const result = this.db
      .prepare('INSERT INTO albums (title, album_key, created_at) VALUES (?, ?, ?)')
      .run(title, key, Date.now());
    return Number(result.lastInsertRowid);
  }

  private upsertArtist(name: string): number {
    const key = normalizeTextKey(name);
    const existing = this.db.prepare('SELECT id FROM artists WHERE name_key = ?').get(key) as
      | { id: number }
      | undefined;
    if (existing) return existing.id;
    const result = this.db
      .prepare('INSERT INTO artists (name, name_key, created_at) VALUES (?, ?, ?)')
      .run(name, key, Date.now());
    return Number(result.lastInsertRowid);
  }

  private writeTrack(input: TrackUpsert): TrackWriteResult {
    const existing = this.db
      .prepare('SELECT * FROM tracks WHERE path_key = ?')
      .get(input.pathKey) as ExistingTrackRow | undefined;
    if (existing && existing.source_id !== input.sourceId) {
      throw new Error('Music track already belongs to another library source');
    }
    const albumId = this.upsertAlbum(input.albumTitle);
    const artistIds: number[] = [];
    const seenArtistIds = new Set<number>();
    for (const name of input.artistNames.map((value) => value.trim()).filter(Boolean)) {
      const artistId = this.upsertArtist(name);
      if (seenArtistIds.has(artistId)) continue;
      seenArtistIds.add(artistId);
      artistIds.push(artistId);
    }
    const existingArtistIds = existing
      ? (
          this.db
            .prepare('SELECT artist_id FROM track_artists WHERE track_id = ? ORDER BY position')
            .all(existing.id) as Array<{ artist_id: number }>
        ).map((row) => row.artist_id)
      : [];
    const artistsChanged =
      artistIds.length !== existingArtistIds.length ||
      artistIds.some((artistId, index) => artistId !== existingArtistIds[index]);
    const now = Date.now();
    const changed =
      artistsChanged ||
      !existing ||
      existing.relative_path !== input.relativePath ||
      existing.file_name !== input.fileName ||
      existing.size_bytes !== input.sizeBytes ||
      existing.mtime_ms !== input.mtimeMs ||
      existing.title !== input.title ||
      existing.artist_text !== input.artistText ||
      existing.album_id !== albumId ||
      existing.duration_ms !== input.durationMs ||
      !sameBuffer(existing.cover_blob, input.cover) ||
      existing.cover_mime !== input.coverMime ||
      existing.lyrics_json !== input.lyricsJson ||
      existing.status !== 'available' ||
      existing.error_message !== input.errorMessage;

    let trackId: number;
    if (!existing) {
      const result = this.db
        .prepare(`
          INSERT INTO tracks (
            source_id, path_key, relative_path, file_name, size_bytes, mtime_ms,
            title, artist_text, album_id, duration_ms, cover_blob, cover_mime,
            lyrics_json, status, error_message, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, ?, ?)
        `)
        .run(
          input.sourceId,
          input.pathKey,
          input.relativePath,
          input.fileName,
          input.sizeBytes,
          input.mtimeMs,
          input.title,
          input.artistText,
          albumId,
          input.durationMs,
          input.cover,
          input.coverMime,
          input.lyricsJson,
          input.errorMessage,
          now,
          now,
        );
      trackId = Number(result.lastInsertRowid);
    } else {
      trackId = existing.id;
      if (changed) {
        this.db
          .prepare(`
            UPDATE tracks SET
              source_id = ?, relative_path = ?, file_name = ?, size_bytes = ?, mtime_ms = ?,
              title = ?, artist_text = ?, album_id = ?, duration_ms = ?, cover_blob = ?,
              cover_mime = ?, lyrics_json = ?, status = 'available', error_message = ?, updated_at = ?
            WHERE id = ?
          `)
          .run(
            input.sourceId,
            input.relativePath,
            input.fileName,
            input.sizeBytes,
            input.mtimeMs,
            input.title,
            input.artistText,
            albumId,
            input.durationMs,
            input.cover,
            input.coverMime,
            input.lyricsJson,
            input.errorMessage,
            now,
            trackId,
          );
      }
    }

    if (!existing || artistsChanged) {
      this.db.prepare('DELETE FROM track_artists WHERE track_id = ?').run(trackId);
      artistIds.forEach((artistId, position) => {
        this.db
          .prepare('INSERT INTO track_artists (track_id, artist_id, position) VALUES (?, ?, ?)')
          .run(trackId, artistId, position);
      });
    }

    const queued = this.db
      .prepare('SELECT 1 FROM playlist_items WHERE playlist_id = ? AND track_id = ?')
      .get(this.libraryPlaylistId, trackId);
    if (!queued) {
      const max = this.db
        .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM playlist_items WHERE playlist_id = ?')
        .get(this.libraryPlaylistId) as { next_position: number };
      this.db
        .prepare('INSERT INTO playlist_items (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)')
        .run(this.libraryPlaylistId, trackId, max.next_position, now);
    }

    return { id: trackId, changed, created: !existing };
  }

  upsertTrack(input: TrackUpsert): TrackWriteResult {
    return transaction(this.db, () => this.writeTrack(input));
  }

  upsertTracks(inputs: TrackUpsert[]): TrackWriteResult[] {
    if (!inputs.length) return [];
    return transaction(this.db, () => inputs.map((input) => this.writeTrack(input)));
  }

  listTracks(): TrackSummary[] {
    const rows = this.db
      .prepare(`
        SELECT t.id, t.file_name, t.title, t.artist_text, COALESCE(a.title, '') AS album,
               t.duration_ms, t.status
        FROM playlist_items pi
        JOIN tracks t ON t.id = pi.track_id
        LEFT JOIN albums a ON a.id = t.album_id
        WHERE pi.playlist_id = ?
        ORDER BY pi.position
      `)
      .all(this.libraryPlaylistId) as Array<{
      id: number;
      file_name: string;
      title: string;
      artist_text: string;
      album: string;
      duration_ms: number;
      status: TrackStatus;
    }>;

    return rows.map((row) => ({
      id: row.id,
      name: row.file_name,
      title: row.title,
      artist: row.artist_text,
      album: row.album,
      duration: row.duration_ms / 1000,
      status: row.status,
    }));
  }

  getTrack(id: number): TrackRecord | null {
    const row = this.db
      .prepare(`
        SELECT t.*, s.root_path AS source_root, COALESCE(a.title, '') AS album
        FROM tracks t
        JOIN library_sources s ON s.id = t.source_id
        LEFT JOIN albums a ON a.id = t.album_id
        WHERE t.id = ?
      `)
      .get(id) as
      | (Omit<ExistingTrackRow, 'cover_blob' | 'cover_mime'> & {
          source_root: string;
          album: string;
          cover_blob: Uint8Array | null;
          cover_mime: string | null;
        })
      | undefined;
    if (!row) return null;

    return {
      id: row.id,
      sourceId: row.source_id,
      sourceRoot: row.source_root,
      pathKey: row.path_key,
      relativePath: row.relative_path,
      fileName: row.file_name,
      sizeBytes: row.size_bytes,
      mtimeMs: row.mtime_ms,
      title: row.title,
      artistText: row.artist_text,
      album: row.album,
      albumId: row.album_id,
      durationMs: row.duration_ms,
      cover: row.cover_blob === null ? null : Buffer.from(row.cover_blob),
      coverMime: row.cover_mime,
      lyricsJson: row.lyrics_json,
      status: row.status,
      errorMessage: row.error_message,
    };
  }

  /** Deletes rows by canonical file key; the files themselves are already gone. */
  deleteTracksByPathKeys(pathKeys: readonly string[]): number {
    const keys = [...new Set(pathKeys.filter(Boolean))];
    if (!keys.length) return 0;
    return transaction(this.db, () => {
      let removed = 0;
      for (let offset = 0; offset < keys.length; offset += 500) {
        const chunk = keys.slice(offset, offset + 500);
        const placeholders = chunk.map(() => '?').join(', ');
        const result = this.db
          .prepare(`DELETE FROM tracks WHERE path_key IN (${placeholders})`)
          .run(...chunk);
        removed += Number(result.changes);
      }
      return removed;
    });
  }

  markMissing(sourceId: number, seenPathKeys: ReadonlySet<string>): number {
    return transaction(this.db, () => {
      const rows = this.db
        .prepare("SELECT id, path_key FROM tracks WHERE source_id = ? AND status != 'missing'")
        .all(sourceId) as Array<{ id: number; path_key: string }>;
      const now = Date.now();
      const update = this.db.prepare("UPDATE tracks SET status = 'missing', updated_at = ? WHERE id = ?");
      let count = 0;
      for (const row of rows) {
        if (seenPathKeys.has(row.path_key)) continue;
        update.run(now, row.id);
        count += 1;
      }
      return count;
    });
  }

  getSettings(): PlayerSettings {
    const row = this.db
      .prepare('SELECT volume, fade_enabled, unmute_volume FROM settings WHERE id = 1')
      .get() as { volume: number; fade_enabled: number; unmute_volume: number };
    return {
      volume: row.volume,
      fadeEnabled: row.fade_enabled === 1,
      unmuteVolume: row.unmute_volume,
    };
  }

  updateSettings(patch: Partial<PlayerSettings>): PlayerSettings {
    const current = this.getSettings();
    const volume = patch.volume ?? current.volume;
    const fadeEnabled = patch.fadeEnabled ?? current.fadeEnabled;
    const unmuteVolume = patch.unmuteVolume ?? (volume > 0 ? volume : current.unmuteVolume);
    this.db
      .prepare('UPDATE settings SET volume = ?, fade_enabled = ?, unmute_volume = ?, updated_at = ? WHERE id = 1')
      .run(volume, fadeEnabled ? 1 : 0, unmuteVolume, Date.now());
    return { volume, fadeEnabled, unmuteVolume };
  }
}
