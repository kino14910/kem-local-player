import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupAlbums } from '../src/client/features/library/albums.ts';

function track(title, album, options = {}) {
  return {
    name: `${title}.mp3`,
    title,
    artist: options.artist ?? '艺术家',
    album,
    cover: options.cover,
    duration: options.duration ?? 60,
    url: `blob:${title}`,
    lyrics: [],
  };
}

test('groups tracks by album, preserves library indices and chooses the first cover', () => {
  const tracks = [
    track('第一首', '  Album ', { artist: '第一位艺术家', duration: 61 }),
    track('另一张专辑', 'Other', { duration: 30 }),
    track('第二首', 'Album', { artist: '第二位艺术家', cover: 'blob:cover', duration: 125 }),
    track('第三首', 'album', { duration: Number.NaN }),
  ];

  const albums = groupAlbums(tracks);

  assert.equal(albums.length, 2);
  assert.deepEqual(albums[0], {
    id: 'album:album',
    title: 'Album',
    artist: '第一位艺术家',
    cover: 'blob:cover',
    tracks: [
      { track: tracks[0], index: 0 },
      { track: tracks[2], index: 2 },
      { track: tracks[3], index: 3 },
    ],
    duration: 186,
  });
  assert.deepEqual(albums[1].tracks, [{ track: tracks[1], index: 1 }]);
});

test('puts missing album metadata last without merging it with a named album', () => {
  const tracks = [
    track('无标签一', ''),
    track('合集曲目', '合集'),
    track('无标签二', '   ', { duration: -1 }),
    track('同名曲目', '未知专辑'),
  ];

  const albums = groupAlbums(tracks);

  assert.deepEqual(albums.map((album) => album.title), ['合集', '未知专辑', '未知专辑']);
  assert.equal(albums[2].id, 'unknown');
  assert.deepEqual(albums[2].tracks.map(({ index }) => index), [0, 2]);
  assert.equal(albums[2].duration, 60);
});

test('sorts album names naturally and handles an empty library', () => {
  const albums = groupAlbums([
    track('十', '专辑 10'),
    track('二', '专辑 2'),
    track('无标签', ''),
    track('一', '专辑 1'),
  ]);

  assert.deepEqual(albums.map((album) => album.title), ['专辑 1', '专辑 2', '专辑 10', '未知专辑']);
  assert.deepEqual(groupAlbums([]), []);
});
