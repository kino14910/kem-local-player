import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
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
    await plugin.apply(ctx);
    assert.deepEqual(await service.listTracks(), []);
    assert.equal(await service.removeTracksByPaths(['/missing/track.mp3']), 0);
    assert.deepEqual(await service.getSettings(), {
      volume: 0.8,
      fadeEnabled: true,
      unmuteVolume: 0.8,
    });
    const bundle = await readFile(new URL('../host-dist/host.mjs', import.meta.url), 'utf8');
    assert.match(bundle, /from "node:sqlite"/);
    assert.doesNotMatch(bundle, /from "(?:better-sqlite3|music-metadata)"/);
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup();
    await rm(directory, { recursive: true, force: true });
  }
});


test('Host activation failure and unload release the database owner', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'kem-host-lifecycle-'));
  const cleanups = [];
  let service;
  const ctx = {
    effect(setup) { cleanups.push(setup()); },
    provide(_name, api) { service = api; },
  };
  t.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    await rm(dataDir, { recursive: true, force: true });
  });
  await assert.rejects(plugin.apply({ ...ctx, provide() { throw new Error('registration failed'); } }, { dataDir }), /registration failed/);
  await plugin.apply(ctx, { dataDir });
  await assert.rejects(plugin.apply(ctx, { dataDir }), /already active/);
  await assert.rejects((await service.addSource(dataDir)).promise, /allowedRoots/);
  await cleanups.at(-1)();
  assert.throws(() => service.onProgress(() => {}), /closed/);
  await plugin.apply(ctx, { dataDir, allowedRoots: [dataDir] });
  assert.equal((await (await service.addSource(dataDir)).promise).added, 0);
});


test('a real Host fiber disposes its service and allows the database to reopen', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'kem-host-fiber-'));
  const ctx = new Context();
  t.after(async () => {
    await ctx.fiber.dispose();
    await rm(dataDir, { recursive: true, force: true });
  });
  const first = ctx.plugin(plugin, { dataDir, allowedRoots: [dataDir] });
  await first.await();
  const library = ctx.get('localPlayerLibrary');
  assert.ok(library);
  let start;
  const scanning = new Promise((resolve) => { start = resolve; });
  library.onProgress((progress) => {
    if (progress.phase === 'scanning') start();
  });
  const job = await library.addSource(dataDir);
  const cancelled = assert.rejects(job.promise, { name: 'AbortError' });
  await scanning;
  await first.dispose();
  await cancelled;
  await assert.rejects(library.listTracks(), /closed/);
  assert.equal(ctx.get('localPlayerLibrary'), undefined);

  const second = ctx.plugin(plugin, { dataDir });
  await second.await();
  assert.deepEqual(await ctx.get('localPlayerLibrary').listTracks(), []);
  await second.dispose();
});


test('the built Host entry loads from a directory with no installed dependencies', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'kem-host-isolated-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await Promise.all([
    cp(new URL('../host.mjs', import.meta.url), join(directory, 'host.mjs')),
    cp(new URL('../host-dist/', import.meta.url), join(directory, 'host-dist'), { recursive: true }),
    cp(new URL('../package.json', import.meta.url), join(directory, 'package.json')),
  ]);
  const { default: isolatedHost } = await import(pathToFileURL(join(directory, 'host.mjs')));
  const ctx = new Context();
  try {
    const fiber = ctx.plugin(isolatedHost, { dataDir: join(directory, 'data') });
    await fiber.await();
    assert.deepEqual(await ctx.get('localPlayerLibrary').listTracks(), []);
  } finally {
    await ctx.fiber.dispose();
  }
});
