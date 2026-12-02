import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hasSearchQuery,
  searchQueryTokens,
  searchTrackMatches,
  searchTracks,
} from '../src/client/features/library/search-tracks.ts';

function track(title, options = {}) {
  return {
    id: options.id ?? title,
    name: options.name ?? `${title}.mp3`,
    title,
    artist: options.artist ?? '未知歌手',
    album: options.album ?? '',
    duration: options.duration ?? 180,
    url: `blob:${title}`,
    lyrics: [],
  };
}

function library() {
  return [
    track('月光下的凤尾竹', { artist: '龚玥', album: '民歌红', name: '01 - 月光下的凤尾竹.flac' }),
    track('Hey Jude', { artist: 'The Beatles', album: 'Past Masters', name: '02 - hey jude.mp3' }),
    track('Love Story', { artist: 'Taylor Swift', album: 'Fearless', name: '03 - Love Story.m4a' }),
    track('夜曲', { artist: '周杰伦', album: '十一月的萧邦', name: '04 - 夜曲.mp3' }),
    track('帮帮忙', { artist: '周杰伦', album: '十一月的萧邦', name: '05 - 帮帮忙.mp3' }),
    track('Sky Full of Stars', { artist: 'Coldplay', album: 'Ghost Stories', name: '06 - sky.mp3' }),
  ];
}

test('matches song title with partial input', () => {
  const tracks = library();
  assert.deepEqual(
    searchTracks(tracks, '凤尾').map((item) => item.title),
    ['月光下的凤尾竹'],
  );
  assert.deepEqual(
    searchTracks(tracks, 'story').map((item) => item.title),
    ['Love Story'],
    '部分匹配不要求从词首开始',
  );
});

test('matches artist, album and file name', () => {
  const tracks = library();

  assert.deepEqual(
    searchTracks(tracks, '周杰伦').map((item) => item.title),
    ['夜曲', '帮帮忙'],
  );
  assert.deepEqual(
    searchTracks(tracks, '十一月的萧邦').map((item) => item.title),
    ['夜曲', '帮帮忙'],
  );
  assert.deepEqual(
    searchTracks(tracks, '.flac').map((item) => item.title),
    ['月光下的凤尾竹'],
    '文件名参与搜索',
  );
  assert.deepEqual(
    searchTracks(tracks, '06 - sky').map((item) => item.title),
    ['Sky Full of Stars'],
  );
});

test('is case insensitive and folds full-width characters', () => {
  const tracks = library();

  assert.deepEqual(
    searchTracks(tracks, 'BEATLES').map((item) => item.title),
    ['Hey Jude'],
  );
  assert.deepEqual(
    searchTracks(tracks, 'hEy JuDe').map((item) => item.title),
    ['Hey Jude'],
  );

  const fullWidth = [track('ＡＢＢＡ', { artist: 'ABBA' })];
  assert.deepEqual(
    searchTracks(fullWidth, 'abba').map((item) => item.title),
    ['ＡＢＢＡ'],
    'NFKC 归一后全角字符可被半角查询命中',
  );
});

test('treats multiple tokens as AND across fields', () => {
  const tracks = library();

  assert.deepEqual(
    searchTracks(tracks, 'beatles jude').map((item) => item.title),
    ['Hey Jude'],
  );
  assert.deepEqual(
    searchTracks(tracks, '周杰伦 帮帮忙').map((item) => item.title),
    ['帮帮忙'],
  );
  assert.deepEqual(
    searchTracks(tracks, '周杰伦 coldplay').map((item) => item.title),
    [],
    '不同曲目的词元不会被拼在一起命中',
  );
});

test('returns the whole library for empty or blank queries', () => {
  const tracks = library();

  for (const query of ['', '   ', '\t\n', undefined, null]) {
    const result = searchTracks(tracks, query);
    assert.equal(result.length, tracks.length);
    assert.deepEqual(result, tracks);
    assert.ok(
      result.every((item, index) => item === tracks[index]),
      '空查询返回原始引用与原顺序',
    );
  }

  assert.deepEqual(searchQueryTokens('   '), []);
  assert.equal(hasSearchQuery('  '), false);
  assert.equal(hasSearchQuery('夜曲'), true);
});

test('returns an empty result without throwing when nothing matches', () => {
  const tracks = library();
  assert.deepEqual(searchTracks(tracks, '不存在的歌曲'), []);
  assert.deepEqual(searchTrackMatches(tracks, 'zzz'), []);
});

test('clearing the query restores the complete library', () => {
  const tracks = library();
  const filtered = searchTracks(tracks, 'jude');
  assert.equal(filtered.length, 1);
  assert.equal(searchTracks(tracks, '').length, tracks.length);
});

test('does not mutate the input array or the track objects', () => {
  const tracks = library();
  const snapshot = structuredClone(tracks);
  const order = tracks.map((item) => item.id);

  searchTracks(tracks, '周杰伦');
  searchTrackMatches(tracks, 'beatles');

  assert.deepEqual(tracks, snapshot);
  assert.deepEqual(
    tracks.map((item) => item.id),
    order,
  );
});

test('keeps original library indices for selection and playback', () => {
  const tracks = library();
  const matches = searchTrackMatches(tracks, '周杰伦');

  const night = matches.find(({ track: item }) => item.title === '夜曲');
  assert.ok(night);
  assert.equal(night.index, 3);
  assert.equal(tracks[night.index], night.track);

  assert.deepEqual(
    searchTrackMatches(tracks, '十一月的萧邦').map(({ index }) => index),
    [3, 4],
  );
});

test('search results survive table sorting without losing their indices', () => {
  const tracks = library();
  const matches = searchTrackMatches(tracks, '周杰伦');
  const sorted = [...matches].sort((left, right) =>
    left.track.title.localeCompare(right.track.title, 'zh-CN'),
  );

  assert.deepEqual(
    sorted.map(({ track: item }) => item.title),
    ['帮帮忙', '夜曲'],
  );
  for (const match of sorted) {
    assert.equal(tracks[match.index], match.track, '排序后仍可按 index 定位原曲目');
  }
});

test('sorted matches stay addressable through virtualized windows', () => {
  const tracks = library();
  const sorted = [...searchTrackMatches(tracks, '周杰伦')].sort((left, right) =>
    right.track.title.localeCompare(left.track.title, 'zh-CN'),
  );

  // 虚拟化只渲染窗口内的行，窗口移动后每行仍带原始 index。
  const windows = [sorted.slice(0, 1), sorted.slice(1, 2)];
  const rendered = windows.flat();

  assert.deepEqual(
    rendered.map(({ track: item }) => item.title),
    ['夜曲', '帮帮忙'],
  );
  assert.deepEqual(
    rendered.map(({ index }) => index),
    [3, 4],
  );
  for (const match of rendered) {
    assert.equal(tracks[match.index], match.track, '窗口内任一行的 index 可直接传给 playAt');
  }
});

test('selection stays on the same track when the query changes', () => {
  const tracks = library();
  const selected = searchTrackMatches(tracks, '周杰伦').find(({ track: item }) => item.title === '夜曲');
  assert.ok(selected);

  const narrowed = searchTrackMatches(tracks, '十一月的萧邦');
  const stillThere = narrowed.find(({ track: item }) => item.id === selected.track.id);

  assert.ok(stillThere, '查询收窄后选中项仍可按 id 找回');
  assert.equal(stillThere.index, selected.index, '选中项下标稳定');

  const cleared = searchTrackMatches(tracks, '');
  assert.equal(cleared.find(({ track: item }) => item.id === selected.track.id)?.index, selected.index);
});

test('searches only the documented metadata fields', () => {
  const tracks = [track('纯音乐', { artist: '某人', album: '某专辑', name: 'track.mp3' })];
  const withNoise = { ...tracks[0], url: 'blob:secret-token', cover: 'blob:cover-123' };

  assert.deepEqual(searchTracks([withNoise], 'secret-token'), []);
  assert.deepEqual(searchTracks([withNoise], 'blob:cover'), []);
});

test('tolerates tracks with missing metadata', () => {
  const tracks = [
    { title: '只有标题' },
    { name: 'only-name.ogg' },
    { artist: '只有艺术家' },
  ];

  assert.deepEqual(
    searchTracks(tracks, '标题').map((item) => item.title),
    ['只有标题'],
  );
  assert.deepEqual(
    searchTracks(tracks, 'only-name').map((item) => item.name),
    ['only-name.ogg'],
  );
  assert.deepEqual(
    searchTracks(tracks, '艺术家').map((item) => item.artist),
    ['只有艺术家'],
  );
});
