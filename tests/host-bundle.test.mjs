import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import plugin from '../host.mjs';

test('built host initializes SQLite and exposes a host-only library service', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'kem-host-bundle-'));
  const cleanups = [];
  let service;
  const ctx = {
    baseUrl: pathToFileURL(join(directory, 'profile.json')).href,
    effect(setup) {
      cleanups.push(setup());
    },
    provide(name, value) {
      assert.equal(name, 'localPlayerLibrary');
      service = value;
    },
  };

  try {
    plugin.apply(ctx);
    assert.deepEqual(await service.listTracks(), []);
    assert.deepEqual(await service.getSettings(), {
      volume: 0.8,
      fadeEnabled: true,
      unmuteVolume: 0.8,
    });
    const bundle = await readFile(new URL('../host-dist/host.mjs', import.meta.url), 'utf8');
    assert.match(bundle, /from "better-sqlite3"/);
    assert.doesNotMatch(bundle, /from "music-metadata"/);
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup();
    await rm(directory, { recursive: true, force: true });
  }
});
