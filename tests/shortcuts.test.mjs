import assert from 'node:assert/strict';
import { test } from 'node:test';
import configuration from '../config.json' with { type: 'json' };
import { registerPlayerShortcuts, playerShortcutDeclarations } from '../host/shortcuts.ts';
import { createShortcutSignal } from '../src/client/services/shortcut-signal.ts';
import { readShortcutSignal } from '../src/client/utils/settings.ts';
import {
  formatPlayerShortcutSignal,
  parsePlayerShortcutSignal,
  SHORTCUT_SIGNAL_KEY,
} from '../src/shared/shortcut-signal.ts';

function createShortcutHost(initial = '') {
  const contributions = [];
  const writes = [];
  const cleanups = [];
  const configuration = {
    value: initial,
    get(key) {
      assert.equal(key, SHORTCUT_SIGNAL_KEY);
      return this.value;
    },
    async update(key, value) {
      assert.equal(key, SHORTCUT_SIGNAL_KEY);
      this.value = value;
      writes.push(value);
    },
  };
  const shortcuts = {
    register(contribution) {
      contributions.push(contribution);
      return () => {};
    },
  };
  const ctx = {
    shortcuts,
    configuration,
    effect(setup) {
      cleanups.push(setup());
    },
  };
  return { ctx, contributions, writes, configuration, cleanups };
}

function createPlayer() {
  let next = 0;
  let previous = 0;
  return {
    player: {
      next() {
        next += 1;
      },
      previous() {
        previous += 1;
      },
    },
    counts: () => ({ next, previous }),
  };
}

test('round-trips the shortcut signal with a bounded history', () => {
  assert.deepEqual(parsePlayerShortcutSignal('12:npn'), {
    sequence: 12,
    actions: ['next', 'previous', 'next'],
  });
  assert.deepEqual(parsePlayerShortcutSignal(''), { sequence: 0, actions: [] });
  assert.deepEqual(parsePlayerShortcutSignal('broken'), { sequence: 0, actions: [] });
  assert.deepEqual(parsePlayerShortcutSignal(3), { sequence: 0, actions: [] });
  assert.equal(
    formatPlayerShortcutSignal(12, ['next', 'previous', 'next']),
    '12:npn',
  );
  assert.equal(
    formatPlayerShortcutSignal(4, Array.from({ length: 40 }, () => 'next')),
    `4:${'n'.repeat(32)}`,
  );
});

test('declares the hidden signal as a client-controlled string setting', () => {
  assert.deepEqual(configuration[SHORTCUT_SIGNAL_KEY], {
    type: 'string',
    default: '',
    clientControlled: true,
    title: '播放快捷键指令',
    description: '由上一首/下一首快捷键写入的内部同步值，请勿手动修改',
  });
});

test('declares previous and next with app and global defaults', () => {
  assert.deepEqual(
    playerShortcutDeclarations.map(({ id, action, defaultAccelerator, defaultGlobalAccelerator }) => ({
      id,
      action,
      defaultAccelerator,
      defaultGlobalAccelerator,
    })),
    [
      {
        id: 'previous-track',
        action: 'previous',
        defaultAccelerator: 'Ctrl+Shift+Left',
        defaultGlobalAccelerator: 'Alt+Shift+Left',
      },
      {
        id: 'next-track',
        action: 'next',
        defaultAccelerator: 'Ctrl+Shift+Right',
        defaultGlobalAccelerator: 'Alt+Shift+Right',
      },
    ],
  );
});

test('waits for the optional shortcut services before registering', () => {
  const host = createShortcutHost();
  let injection;
  registerPlayerShortcuts({
    inject(deps, callback) {
      injection = { deps, callback };
    },
  });
  assert.deepEqual(injection.deps, ['shortcuts', 'configuration']);
  assert.equal(host.contributions.length, 0);
  injection.callback(host.ctx);
  assert.deepEqual(
    host.contributions.map(({ id, title }) => ({ id, title })),
    [
      { id: 'previous-track', title: '上一首' },
      { id: 'next-track', title: '下一首' },
    ],
  );
});

test('forwards triggers in order and continues the stored sequence', async () => {
  const host = createShortcutHost('7:np');
  registerPlayerShortcuts(host.ctx);

  await host.contributions[1].onTrigger();
  assert.deepEqual(host.writes, ['8:npn']);
  await host.contributions[0].onTrigger();
  assert.deepEqual(host.writes, ['8:npn', '9:npnp']);
  assert.equal(host.configuration.value, '9:npnp');
});

test('serializes concurrent triggers in a single history', async () => {
  const host = createShortcutHost();
  registerPlayerShortcuts(host.ctx);

  await Promise.all([
    host.contributions[0].onTrigger(),
    host.contributions[1].onTrigger(),
  ]);
  assert.deepEqual(host.writes, ['1:p', '2:pn']);
});

test('stops writing after the shortcut owner unloads', async () => {
  const host = createShortcutHost();
  registerPlayerShortcuts(host.ctx);

  for (const cleanup of host.cleanups) cleanup();
  await host.contributions[0].onTrigger();
  assert.deepEqual(host.writes, []);
});

test('replays only actions the renderer has not seen', () => {
  const { player, counts } = createPlayer();
  const signal = createShortcutSignal(player);

  signal.apply('5:n');
  assert.deepEqual(counts(), { next: 0, previous: 0 });

  signal.apply('6:n');
  assert.deepEqual(counts(), { next: 1, previous: 0 });

  signal.apply('9:npn');
  assert.deepEqual(counts(), { next: 3, previous: 1 });

  signal.apply('9:npn');
  assert.deepEqual(counts(), { next: 3, previous: 1 });

  signal.apply('3:p');
  assert.deepEqual(counts(), { next: 3, previous: 1 });
  signal.apply('4:n');
  assert.deepEqual(counts(), { next: 4, previous: 1 });

  signal.dispose();
  signal.apply('5:n');
  assert.deepEqual(counts(), { next: 4, previous: 1 });
});

test('acts once when the retained history cannot cover the gap', () => {
  const { player, counts } = createPlayer();
  const signal = createShortcutSignal(player);

  signal.apply('0:');
  signal.apply(`40:${'n'.repeat(32)}`);
  assert.deepEqual(counts(), { next: 1, previous: 0 });
});

test('ignores a missing snapshot until a known signal arrives', () => {
  const { player, counts } = createPlayer();
  const signal = createShortcutSignal(player);

  signal.apply(undefined);
  signal.apply('0:');
  signal.apply('1:p');
  assert.deepEqual(counts(), { next: 0, previous: 1 });
});

test('reads the signal only from the player plugin snapshot', () => {
  const snapshot = (settings) => ({
    bootId: 'boot',
    revision: 1,
    plugins: [{ id: 'local-player', settings }],
  });

  assert.equal(readShortcutSignal(snapshot({ [SHORTCUT_SIGNAL_KEY]: '3:n' })), '3:n');
  assert.equal(readShortcutSignal(snapshot({ [SHORTCUT_SIGNAL_KEY]: 3 })), undefined);
  assert.equal(readShortcutSignal(snapshot({})), undefined);
  assert.equal(readShortcutSignal(null), undefined);
});
