import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createService, hydrate, makeTrack } from './player-fixture.mjs';

function directory(id, trackCount, status = 'ready') {
  return {
    id,
    name: id,
    path: id,
    pathKey: id,
    signature: 'signature',
    trackCount,
    status,
    warningCount: 0,
    addedAt: 0,
    updatedAt: 0,
  };
}

function mockRevoke(t) {
  const revoked = [];
  const original = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => revoked.push(url);
  t.after(() => {
    if (original === undefined) delete URL.revokeObjectURL;
    else URL.revokeObjectURL = original;
  });
  return revoked;
}

test('removing the playing track stops playback and keeps the remaining order', async (t) => {
  const revoked = mockRevoke(t);
  const { service } = createService();
  const tracks = ['a', 'b', 'c'].map((id) => makeTrack(id, { directoryId: 'dir' }));
  hydrate(service, tracks, 1, {
    musicDirectories: [directory('dir', 3)],
  });
  await service.playAt(1);
  assert.equal(service.getState().status, 'playing');

  assert.equal(await service.removeTracks(['b']), 1);
  const state = service.getState();
  assert.deepEqual(state.tracks.map((track) => track.id), ['a', 'c']);
  assert.equal(state.current, 1);
  assert.equal(state.playing, false);
  assert.equal(state.status, 'stopped');
  assert.equal(state.musicDirectories[0].trackCount, 2);
  assert.deepEqual(revoked, ['blob:b']);
});

test('removing a queued track leaves playback alone and drops the queue reference', async () => {
  const { service } = createService();
  hydrate(
    service,
    ['a', 'b', 'c'].map((id) => makeTrack(id, { directoryId: 'dir' })),
    0,
    { musicDirectories: [directory('dir', 3)] },
  );
  await service.playAlbum([0, 1, 2]);
  assert.equal(service.getState().status, 'playing');

  assert.equal(await service.removeTracks(['b']), 1);
  assert.deepEqual(service.getState().tracks.map((track) => track.id), ['a', 'c']);
  assert.equal(service.getState().current, 0);
  assert.equal(service.getState().status, 'playing');

  await service.next();
  assert.equal(service.getState().current, 1);
  assert.equal(service.getState().tracks[1].id, 'c');
});

test('an emptied directory becomes empty and unknown ids are ignored', async () => {
  const { service } = createService();
  hydrate(service, [makeTrack('a', { directoryId: 'dir' })], 0, {
    musicDirectories: [directory('dir', 1)],
  });

  assert.equal(await service.removeTracks(['missing']), 0);
  assert.equal(service.getState().tracks.length, 1);

  assert.equal(await service.removeTracks(['a']), 1);
  const state = service.getState();
  assert.deepEqual(state.tracks, []);
  assert.equal(state.current, -1);
  assert.equal(state.status, 'idle');
  assert.equal(state.musicDirectories[0].trackCount, 0);
  assert.equal(state.musicDirectories[0].status, 'empty');
});
