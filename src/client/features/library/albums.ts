import type { Track } from '../../state/player-store.ts';

export interface AlbumTrack {
  track: Track;
  index: number;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  cover?: string;
  tracks: AlbumTrack[];
  duration: number;
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

export function groupAlbums(tracks: Track[]): Album[] {
  const groups = new Map<string, Album>();

  tracks.forEach((track, index) => {
    const title = track.album.trim();
    const id = title ? `album:${title.normalize('NFKC').toLocaleLowerCase('zh-CN')}` : 'unknown';
    let album = groups.get(id);
    if (!album) {
      album = {
        id,
        title: title || '未知专辑',
        artist: track.artist,
        cover: track.cover,
        tracks: [],
        duration: 0,
      };
      groups.set(id, album);
    }
    album.cover ||= track.cover;
    album.tracks.push({ track, index });
    if (Number.isFinite(track.duration) && track.duration > 0) album.duration += track.duration;
  });

  return [...groups.values()].sort((left, right) => {
    if (left.id === 'unknown') return right.id === 'unknown' ? 0 : 1;
    if (right.id === 'unknown') return -1;
    return collator.compare(left.title, right.title);
  });
}
