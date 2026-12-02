import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { parseSync } from 'vite';
import pkg from '../package.json' with { type: 'json' };
import manifest from '../manifest.json' with { type: 'json' };
import configuration from '../config.json' with { type: 'json' };

const sharedModules = new Set([
  'svelte',
  'svelte/internal/client',
  'svelte/internal/disclose-version',
  'svelte/store',
  'svelte/reactivity',
]);
const root = new URL(`../${manifest.client.root}/`, import.meta.url);
const entry = new URL(manifest.client.entry, root);

test('keeps bundled build dependencies out of offline runtime installation', () => {
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.equal(pkg.devDependencies['music-metadata'], '^13.0.1');
});

test('declares a valid market category and searchable tags', () => {
  const categories = new Set([
    'media', 'productivity', 'development', 'system', 'network',
    'customization', 'integration', 'game', 'other',
  ]);
  assert.ok(categories.has(manifest.category), `Invalid category: ${manifest.category}`);
  assert.ok(Array.isArray(manifest.tags) && manifest.tags.length > 0);
  assert.ok(manifest.tags.length <= 20);
  for (const tag of manifest.tags) {
    assert.ok(tag.length <= 32, `Tag too long: ${tag}`);
    assert.match(tag, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `Invalid tag: ${tag}`);
  }
});

test('declares the fade switch for the KEM settings page', async () => {
  const key = 'local-player.fade';
  assert.deepEqual(configuration[key], {
    type: 'boolean',
    default: true,
    title: '淡入淡出',
    description: '切歌、暂停与继续播放时平滑过渡音量',
  });

  const code = (await Promise.all(
    (await listClientFiles(root)).map((file) => readFile(new URL(file), 'utf8')),
  )).join('\n');
  assert.match(code, /local-player\.fade/);

  const playerPage = await readFile(new URL('../src/client/features/library/PlayerMain.svelte', import.meta.url), 'utf8');
  assert.doesNotMatch(playerPage, /playback-settings-title|fade-label|setFadeEnabled/);
});

test('declares the import autoplay switch for the KEM settings page', async () => {
  const key = 'local-player.autoPlayOnImport';
  assert.deepEqual(configuration[key], {
    type: 'boolean',
    default: false,
    title: '导入后自动播放',
    description: '导入音乐目录后是否自动开始播放',
  });

  const code = (await Promise.all(
    (await listClientFiles(root)).map((file) => readFile(new URL(file), 'utf8')),
  )).join('\n');
  assert.match(code, /local-player\.autoPlayOnImport/);
});

test('reads the effective fade setting from the plugin Host snapshot', async () => {
  const { get } = await import('svelte/store');
  const { readFadeEnabled } = await import('../src/client/utils/settings.ts');
  const { PlayerService } = await import('../src/client/core/player-service.ts');
  const { createPlayerStore } = await import('../src/client/state/player-store.ts');
  const service = new PlayerService();
  const player = createPlayerStore(service);
  const key = 'local-player.fade';
  const snapshot = (settings, id = 'local-player') => ({
    bootId: 'boot-a',
    revision: 1,
    plugins: [{ id, settings }],
  });

  try {
    service.setFadeEnabled(readFadeEnabled(snapshot({ [key]: false })));
    assert.equal(get(player).fadeEnabled, false);
    service.setFadeEnabled(readFadeEnabled(snapshot({ [key]: true })));
    assert.equal(get(player).fadeEnabled, true);
    service.setFadeEnabled(readFadeEnabled(snapshot({ [key]: 'false' })));
    assert.equal(get(player).fadeEnabled, true);
    service.setFadeEnabled(readFadeEnabled(snapshot(undefined)));
    assert.equal(get(player).fadeEnabled, true);
    service.setFadeEnabled(readFadeEnabled(null));
    assert.equal(get(player).fadeEnabled, true);
    service.setFadeEnabled(readFadeEnabled(snapshot({ [key]: false }, 'other-plugin')));
    assert.equal(get(player).fadeEnabled, true);
  } finally {
    await service.dispose();
  }
});

test('bundles segmented control styles for the offline renderer', async () => {
  const code = (await Promise.all((await listClientFiles(root)).map((file) => readFile(new URL(file), 'utf8')))).join('\n');
  assert.match(code, /view-switch gap-1 p-1 rounded-xl/);
  assert.match(code, /transition-\[top,left,width,height\] duration-180/);
  assert.match(code, /\.view-switch\s+\[data-part=["']?item-text/);
});

test('keeps current track highlighting reactive in both library views', async () => {
  const playerPage = await readFile(new URL('../src/client/features/library/PlayerMain.svelte', import.meta.url), 'utf8');
  const libraryView = await readFile(new URL('../src/client/features/library/LibraryView.svelte', import.meta.url), 'utf8');
  const albumsPage = await readFile(new URL('../src/client/features/library/AlbumsView.svelte', import.meta.url), 'utf8');

  // The library table lives in its own component; the page only wires props.
  assert.ok(playerPage.includes('<LibraryView'));
  assert.ok(playerPage.includes('tracks={$player.tracks}'));
  assert.ok(playerPage.includes('current={libraryCurrent}'));
  assert.ok(playerPage.includes('playing={$player.playing}'));
  assert.ok(playerPage.includes('{searchQuery}'));
  assert.ok(playerPage.includes("value='library'"));
  assert.ok(playerPage.includes('音乐库'));
  assert.ok(!playerPage.includes('<table'), 'no table markup is left in the page');

  assert.match(libraryView, /let currentTrackId = \$derived\(tracks\[current\]\?\.id/);
  assert.ok(libraryView.includes('<PlayingIndicator {playing} />'));
  assert.ok(libraryView.includes('class:current={isCurrent}'));
  assert.match(libraryView, /\.data-row\.current\s*\{[^}]*background-color:/s);
  assert.doesNotMatch(libraryView, /\$player/, 'the view must read the store through props only');

  assert.ok(albumsPage.includes('{const currentTrack = $derived(index === current)}'));
  assert.ok(albumsPage.includes('{ current: currentTrack }]'));
  assert.ok(albumsPage.includes('<PlayingIndicator {playing} />'));
  assert.match(albumsPage, /\.album-track\.current\s*\{[^}]*background:/s);
});

test('the page hands search to the extracted components', async () => {
  const playerPage = await readFile(new URL('../src/client/features/library/PlayerMain.svelte', import.meta.url), 'utf8');

  assert.ok(playerPage.includes("import LibrarySearch from './LibrarySearch.svelte'"));
  assert.match(playerPage, /<LibrarySearch[\s\S]*?onValueChange=/);
  assert.doesNotMatch(playerPage, /searchTracks|toLowerCase\(\)/, 'filtering belongs to LibraryView');
});

test('the footer exposes the play queue through a Popover', async () => {
  const footer = await readFile(new URL('../src/client/features/player/PlayerFooter.svelte', import.meta.url), 'utf8');
  const popover = await readFile(new URL('../src/client/features/player/PlaylistPopover.svelte', import.meta.url), 'utf8');

  assert.ok(footer.includes('<div class="extras">'));
  assert.ok(footer.includes('<PlaylistPopover />'));
  assert.ok(popover.includes("import { Popover } from 'bits-ui'"));
  assert.ok(popover.includes('<Popover.Root bind:open>'));
  assert.ok(popover.includes('<Popover.Content'));
  assert.ok(popover.includes('aria-label="播放列表"'));
  assert.ok(popover.includes('service.playQueueAt(index)'));
  assert.ok(popover.includes('service.queue.moveByIndex(index, index - 1)'));
  assert.ok(popover.includes('service.queue.removeAt(index)'));
  assert.ok(popover.includes('data-testid="queue-empty"'));
});

test('bundles the unified style entry with Tailwind, Skeleton, and the rem theme', async () => {
  const client = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
  const indexCss = await readFile(new URL('../src/client/assets/index.css', import.meta.url), 'utf8');
  const tailwindCss = await readFile(new URL('../src/client/assets/tailwind.css', import.meta.url), 'utf8');

  assert.ok(client.includes("from './client/assets/index.css?inline'"));
  assert.ok(indexCss.includes('@import "./tailwind.css"'));
  assert.ok(indexCss.includes('@import "./themes/rem.css"'));
  assert.ok(indexCss.includes("@import '@skeletonlabs/skeleton'"));
  assert.ok(indexCss.includes("@import '@skeletonlabs/skeleton-svelte'"));
  assert.ok(indexCss.includes("@import '@skeletonlabs/skeleton/themes/cerberus'"));
  assert.ok(tailwindCss.includes("@import 'tailwindcss'"));

  let foundTokens = false;
  for (const file of await listClientFiles(root)) {
    const code = await readFile(new URL(file), 'utf8');
    if (/--color-primary-50\s*:/.test(code) && /--color-root-bg-light\s*:/.test(code)) {
      foundTokens = true;
    }
  }
  assert.ok(foundTokens, 'Expected Skeleton theme tokens in the client bundle');
});

async function listClientFiles(dir) {
  const files = [];
  for (const child of await readdir(dir, { withFileTypes: true })) {
    if (child.isDirectory()) {
      files.push(...await listClientFiles(new URL(child.name + '/', dir)));
    } else {
      assert.ok(child.isFile() && child.name.endsWith('.js'), `Unexpected client file: ${child.name}`);
      files.push(new URL(child.name, dir).href);
    }
  }
  return files;
}

test('ships a native ESM entry and a reachable chunk under the client publish root', async () => {
  assert.equal(manifest.client.root, './dist');
  assert.equal(manifest.client.entry, './client.js');
  assert.equal(manifest.host, './host.mjs');
  assert.deepEqual(pkg.files, ['dist/', 'host.mjs', 'host-dist/', 'manifest.json', 'config.json']);

  const files = new Set(await listClientFiles(root));
  const visited = new Set();
  const bare = new Set();
  async function visit(url) {
    if (visited.has(url.href)) return;
    assert.ok(files.has(url.href), `Module is missing from the client publish root: ${url.href}`);
    visited.add(url.href);
    const code = await readFile(url, 'utf8');
    const { module, errors } = parseSync(url.pathname, code);
    assert.deepEqual(errors, []);
    assert.equal(module.hasModuleSyntax, true);
    assert.doesNotMatch(code, /__KEM_CLIENT_PLUGIN__|\bKEM_PLATFORM\b/);
    const refs = [
      ...module.staticImports.map(({ moduleRequest }) => moduleRequest.value),
      ...module.staticExports.flatMap(({ entries }) =>
        entries.flatMap(({ moduleRequest }) => moduleRequest ? [moduleRequest.value] : [])),
      ...module.dynamicImports.map(({ moduleRequest: { start, end } }) => {
        const { program } = parseSync(url.pathname, code.slice(start, end));
        const [statement] = program.body;
        assert.ok(statement?.type === 'ExpressionStatement' &&
          statement.expression.type === 'Literal' && typeof statement.expression.value === 'string',
        'Expected a literal dynamic import');
        return statement.expression.value;
      }),
    ];
    for (const id of refs) {
      if (id.startsWith('./') || id.startsWith('../')) {
        await visit(new URL(id, url));
      } else {
        assert.ok(sharedModules.has(id), `Unsupported client import: ${id}`);
        bare.add(id);
      }
    }
  }

  await visit(entry);
  assert.ok(visited.size > 1, 'Expected the entry to load a separate JS chunk');
  assert.deepEqual(visited, files, 'Every emitted JS file must be reachable from the entry');
  for (const id of ['svelte/internal/client', 'svelte/internal/disclose-version']) {
    assert.ok(bare.has(id), `Expected shared external: ${id}`);
  }
  // `svelte/store` is external only when a contribution imports it directly;
  // the shared footer-action registry is such a contribution.
  assert.equal(bare.has('svelte/store'), true);

  // --conditions=browser selects the same Svelte client exports as the renderer.
  const { default: plugin } = await import(entry.href);
  assert.deepEqual(plugin.inject, [
    'navRail',
    'surfaces',
    'mediaSession',
    'runtimeSnapshot',
    'desktop',
  ]);
  assert.equal(typeof plugin.apply, 'function');
});
