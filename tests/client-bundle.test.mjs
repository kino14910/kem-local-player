import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { parseSync } from 'vite';
import manifest from '../package.json' with { type: 'json' };

const sharedModules = new Set([
  'svelte',
  'svelte/internal/client',
  'svelte/internal/disclose-version',
  'svelte/store',
  'svelte/reactivity',
]);
const root = new URL(`../${manifest.kem.client.root}/`, import.meta.url);
const entry = new URL(manifest.kem.client.entry, root);

test('keeps bundled build dependencies out of offline runtime installation', () => {
  assert.deepEqual(manifest.dependencies ?? {}, { 'better-sqlite3': '^13.2.0' });
  assert.equal(manifest.devDependencies['music-metadata'], '^13.0.1');
});

test('declares a valid market category and searchable tags', () => {
  const categories = new Set([
    'media', 'productivity', 'development', 'system', 'network',
    'customization', 'integration', 'game', 'other',
  ]);
  assert.ok(categories.has(manifest.kem.category), `Invalid category: ${manifest.kem.category}`);
  assert.ok(Array.isArray(manifest.kem.tags) && manifest.kem.tags.length > 0);
  assert.ok(manifest.kem.tags.length <= 20);
  for (const tag of manifest.kem.tags) {
    assert.ok(tag.length <= 32, `Tag too long: ${tag}`);
    assert.match(tag, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `Invalid tag: ${tag}`);
  }
});

test('declares the fade switch for the KEM settings page', async () => {
  const key = 'local-player.fade';
  assert.deepEqual(manifest.kem.configuration?.[key], {
    type: 'boolean',
    default: true,
    title: '淡入淡出',
    description: '切歌、暂停与继续播放时平滑过渡音量',
  });

  const code = (await Promise.all(
    (await listClientFiles(root)).map((file) => readFile(new URL(file), 'utf8')),
  )).join('\n');
  assert.match(code, /local-player\.fade/);

  const playerPage = await readFile(new URL('../src/PlayerMain.svelte', import.meta.url), 'utf8');
  assert.doesNotMatch(playerPage, /playback-settings-title|fade-label|setFadeEnabled/);
});

test('declares the import autoplay switch for the KEM settings page', async () => {
  const key = 'local-player.autoPlayOnImport';
  assert.deepEqual(manifest.kem.configuration?.[key], {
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
  const { readFadeEnabled } = await import('../src/sdk/settings.ts');
  const { player, setFadeEnabled, disposePlayer } = await import('../src/player-store.ts');
  const key = 'local-player.fade';
  const snapshot = (settings, id = 'local-player') => ({
    bootId: 'boot-a',
    revision: 1,
    plugins: [{ id, settings }],
  });

  try {
    setFadeEnabled(readFadeEnabled(snapshot({ [key]: false })));
    assert.equal(get(player).fadeEnabled, false);
    setFadeEnabled(readFadeEnabled(snapshot({ [key]: true })));
    assert.equal(get(player).fadeEnabled, true);
    setFadeEnabled(readFadeEnabled(snapshot({ [key]: 'false' })));
    assert.equal(get(player).fadeEnabled, true);
    setFadeEnabled(readFadeEnabled(snapshot(undefined)));
    assert.equal(get(player).fadeEnabled, true);
    setFadeEnabled(readFadeEnabled(null));
    assert.equal(get(player).fadeEnabled, true);
    setFadeEnabled(readFadeEnabled(snapshot({ [key]: false }, 'other-plugin')));
    assert.equal(get(player).fadeEnabled, true);
  } finally {
    disposePlayer();
  }
});

test('bundles segmented control styles for the offline renderer', async () => {
  const code = (await Promise.all((await listClientFiles(root)).map((file) => readFile(new URL(file), 'utf8')))).join('\n');
  assert.match(code, /\.view-switch\s+\[data-part=["']?control/);
  assert.match(code, /\.view-switch\s+\[data-part=["']?indicator/);
  assert.match(code, /\.view-switch\s+\[data-part=["']?item-text/);
});

test('keeps current track highlighting reactive in both library views', async () => {
  const playerPage = await readFile(new URL('../src/PlayerMain.svelte', import.meta.url), 'utf8');
  const playlistView = await readFile(new URL('../src/PlaylistView.svelte', import.meta.url), 'utf8');
  const albumsPage = await readFile(new URL('../src/AlbumsView.svelte', import.meta.url), 'utf8');

  // The playlist moved into its own component; the page only wires props through.
  assert.ok(playerPage.includes('<PlaylistView'));
  assert.ok(playerPage.includes('tracks={$player.tracks}'));
  assert.ok(playerPage.includes('current={$player.current}'));
  assert.ok(playerPage.includes('playing={$player.playing}'));
  assert.ok(playerPage.includes('{searchQuery}'));
  assert.ok(!playerPage.includes('<table'), 'no table markup is left in the page');

  assert.match(playlistView, /let currentTrackId = \$derived\(tracks\[current\]\?\.id/);
  assert.ok(playlistView.includes('<PlayingIndicator {playing} />'));
  assert.ok(playlistView.includes('class:current={isCurrent}'));
  assert.match(playlistView, /\.data-row\.current\s*\{[^}]*background-color:/s);
  assert.doesNotMatch(playlistView, /\$player/, 'the view must read the store through props only');

  assert.ok(albumsPage.includes('{const currentTrack = $derived(index === current)}'));
  assert.ok(albumsPage.includes('{ current: currentTrack }]'));
  assert.ok(albumsPage.includes('<PlayingIndicator {playing} />'));
  assert.match(albumsPage, /\.album-track\.current\s*\{[^}]*background:/s);
});

test('the page hands search to the extracted components', async () => {
  const playerPage = await readFile(new URL('../src/PlayerMain.svelte', import.meta.url), 'utf8');

  assert.ok(playerPage.includes("import PlaylistSearch from './PlaylistSearch.svelte'"));
  assert.match(playerPage, /<PlaylistSearch[\s\S]*?onValueChange=/);
  assert.doesNotMatch(playerPage, /searchTracks|toLowerCase\(\)/, 'filtering belongs to PlaylistView');
});

test('inherits the host theme without injecting global Skeleton tokens', async () => {
  for (const file of await listClientFiles(root)) {
    const code = await readFile(new URL(file), 'utf8');
    assert.doesNotMatch(code, /--color-primary-50\s*:/);
    assert.doesNotMatch(code, /--color-root-bg-light\s*:/);
  }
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
  assert.equal(manifest.kem.client.root, './dist');
  assert.equal(manifest.kem.client.entry, './client.js');
  assert.equal(manifest.kem.host, './host.mjs');
  assert.deepEqual(manifest.files, ['dist/', 'host.mjs', 'host-dist/']);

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
  // `svelte/store` is only an external when a contribution imports it directly.
  assert.equal(bare.has('svelte/store'), false, 'the player store is bundled, not shared');

  // --conditions=browser selects the same Svelte client exports as the renderer.
  const { default: plugin } = await import(entry.href);
  assert.deepEqual(plugin.inject, ['navRail', 'surfaces']);
  assert.equal(typeof plugin.apply, 'function');
});

test('registers the nav page, footer and desktop scope on one plugin fiber', async (t) => {
  const events = [];
  let listener;
  let nav;
  let surface;
  const effects = [];
  const scope = 'scope-local-player';
  const windowStub = {
    kemDesktop: {
      contributions: {
        open: async () => scope,
        menu: async (key, items) => events.push(['menu', key, items.map(({ id }) => id)]),
        caption: async (key, text) => events.push(['caption', key, text]),
        close: async (key) => events.push(['close', key]),
        onAction: (next) => {
          listener = next;
          return () => events.push(['unsubscribe']);
        },
      },
    },
  };
  // Cordis executes an effect immediately and keeps its disposer for fiber unload.
  const provided = new Map();
  const ctx = {
    effect(setup) {
      effects.push(setup());
      return async () => {};
    },
    provide(name, value) {
      provided.set(name, value);
      return () => provided.delete(name);
    },
    get(name, strict = true) {
      return strict || provided.has(name) ? provided.get(name) : undefined;
    },
    navRail: {
      add(item) {
        nav = item;
        return async () => {};
      },
    },
    surfaces: {
      register(name, id, component) {
        surface = { name, id, component };
        return async () => {};
      },
    },
  };

  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const style = { dataset: {}, textContent: '', remove() {} };
  globalThis.window = windowStub;
  globalThis.document = {
    createElement: () => style,
    head: { append() {} },
  };
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });
  const { default: plugin } = await import(entry.href);
  await plugin.apply(ctx);

  assert.equal(nav.id, 'local-player');
  assert.equal(nav.label, '本地播放器');
  assert.equal(typeof nav.icon, 'function');
  assert.equal(typeof nav.view, 'function');
  assert.deepEqual(
    { name: surface.name, id: surface.id },
    { name: 'footer', id: 'local-player' },
  );
  assert.equal(typeof surface.component, 'function');
  assert.deepEqual(
    events.filter(([type]) => type === 'menu'),
    [['menu', scope, ['previous', 'toggle', 'next']]],
  );
  // The player keeps its desktop scope for the tray menu only; lyric captions
  // belong to the independent `local-lyrics` plugin now.
  assert.deepEqual(events.filter(([type]) => type === 'caption'), []);
  assert.equal(typeof listener, 'function');

  // The player, lyrics and source services are published from the same fiber
  // as the UI.
  const playerApi = provided.get('player');
  assert.ok(playerApi, 'the player service must be provided');
  assert.equal(playerApi.version, 1);
  const snapshot = await playerApi.getSnapshot();
  assert.equal(snapshot.state, 'idle');
  assert.equal(snapshot.currentTrack, null);
  assert.equal(snapshot.clock.trackId, null);

  const lyricsApi = provided.get('lyrics');
  assert.equal(typeof lyricsApi.getForTrack, 'function');
  assert.equal(await lyricsApi.getForTrack({ trackId: 'missing' }).catch((error) => error.code), 'NOT_FOUND');

  const sourceApi = provided.get('librarySource');
  assert.equal(typeof sourceApi.open, 'function');
  assert.equal(
    await sourceApi.open({ id: 'audio:missing', kind: 'audio' }).catch((error) => error.code),
    'NOT_FOUND',
  );

  // Cordis disposes in reverse registration order; mirror that here so the
  // teardown order the plugin relies on is actually exercised.
  for (const cleanup of [...effects].reverse()) await cleanup();
  assert.ok(events.some(([type, key]) => type === 'close' && key === scope));
  assert.ok(events.some(([type]) => type === 'unsubscribe'));
  for (const [name, api] of [
    ['player', playerApi],
    ['lyrics', lyricsApi],
    ['librarySource', sourceApi],
  ]) {
    await assert.rejects(
      name === 'player' ? api.getSnapshot() : name === 'lyrics' ? api.getForTrack({ trackId: 'x' }) : api.open({ id: 'audio:x', kind: 'audio' }),
      (error) => error.code === 'PLUGIN_INACTIVE',
      `${name} must not serve a disposed player`,
    );
  }
});
