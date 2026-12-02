import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';

const dialogUrl = new URL('../src/client/features/music-directories/MusicDirectoryDialog.svelte', import.meta.url);
const playerUrl = new URL('../src/client/features/library/PlayerMain.svelte', import.meta.url);

test('the directory dialog uses the Bits UI composition API only', async () => {
  const source = await readFile(dialogUrl, 'utf8');

  assert.match(source, /import\s*\{\s*Dialog\s*\}\s*from\s*'bits-ui'/);
  for (const part of ['Root', 'Portal', 'Overlay', 'Content', 'Title', 'Description', 'Close']) {
    assert.match(source, new RegExp(`<Dialog\\.${part}[\\s>]`), `Missing Dialog.${part}`);
  }
  assert.match(source, /<Dialog\.Portal>/);
  assert.doesNotMatch(source, /<dialog[\s>]/, 'Native dialog elements are not allowed');
  assert.doesNotMatch(source, /from\s*'@skeletonlabs\/skeleton-svelte\/[^']*dialog/i);
  assert.doesNotMatch(source, /showModal\(/);
});

test('the dialog owns no library state and reports every action through callbacks', async () => {
  const source = await readFile(dialogUrl, 'utf8');

  for (const prop of [
    'open',
    'directories',
    'onOpenChange',
    'onAddDirectory',
    'onRemoveDirectory',
  ]) {
    assert.match(source, new RegExp(`\\b${prop}\\b`), `Missing prop ${prop}`);
  }
  assert.doesNotMatch(source, /\$player/, 'the dialog must not read the player store');
  assert.match(source, /\$bindable/, 'open is bound to Dialog.Root through a bindable prop');
  assert.match(source, /<Dialog\.Root bind:open \{onOpenChange\}>/);
  assert.match(source, /<FileUpload[\s\S]*?directory[\s\S]*?onFileAccept=\{acceptFolder\}/);
  assert.match(source, /aria-label=\{`从曲库移除 \$\{directory\.name\}`\}/);
  assert.match(source, /磁盘上的文件不会被删除/);
  assert.match(source, /data-testid="music-directory-empty"/);
  assert.match(source, /role="progressbar"/);
  assert.match(source, /aria-live="polite"/);
});

test('the dialog is styled with Tailwind utilities and theme-aware CSS', async () => {
  const source = await readFile(dialogUrl, 'utf8');

  for (const utility of ['fixed', 'z-50', 'rounded-2xl', 'overflow-hidden', 'flex-col']) {
    assert.ok(source.includes(utility), `Missing Tailwind utility ${utility}`);
  }
  assert.doesNotMatch(source, /light-dark\([^)]*\)[^;\n]*\][^;\n]*"/, 'light-dark() must not be used inside Tailwind arbitrary values');
  assert.match(source, /:global\(\.md-panel\)/);
  assert.match(source, /prefers-reduced-motion/);
});

test('the dialog accepts dropped folders through the shared import path', async () => {
  const source = await readFile(dialogUrl, 'utf8');

  for (const handler of ['ondragenter', 'ondragover', 'ondragleave', 'ondrop']) {
    assert.match(source, new RegExp(`${handler}=\\{`), `Missing ${handler}`);
  }
  assert.match(source, /collectDroppedFolders/);
  assert.match(source, /data-testid="music-directory-drop-zone"/);
  assert.match(source, /onAddDirectory\(files\)/, 'drops reuse the library import callback');
  assert.match(source, /event\.preventDefault\(\)/, 'browser drop defaults are cancelled');
  assert.match(source, /dragDepth = 0/, 'drag state resets when the dialog closes');
  assert.match(source, /session \+= 1/, 'in-flight drops are scoped to the open session');
  assert.match(source, /readingDrop/);
  assert.doesNotMatch(source, /File\.path\b|webUtils|getPathForFile/);
  assert.doesNotMatch(source, /from 'electron'|require\('electron'\)|require\('node:fs'\)/);
});

test('PlayerMain delegates directory management to the dialog', async () => {
  const source = await readFile(playerUrl, 'utf8');

  assert.match(source, /import MusicDirectoryDialog from '\.\.\/music-directories\/MusicDirectoryDialog\.svelte'/);
  assert.match(source, /<MusicDirectoryDialog[\s\S]*?directories=\{\$player\.musicDirectories\}/);
  assert.match(source, /onAddDirectory=\{\(files\) => service\.addMusicDirectory\(files\)\}/);
  assert.match(source, /onRemoveDirectory=\{\(id\) => service\.removeMusicDirectory\(id\)\}/);
  assert.equal((source.match(/管理音乐目录/g) ?? []).length, 2, 'Header and empty state share the entry');
  assert.doesNotMatch(source, /FileUpload|添加音乐文件夹|selectFolder/);
});
