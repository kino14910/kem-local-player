import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const libraryUrl = new URL('../src/client/features/library/LibraryView.svelte', import.meta.url);
const playerUrl = new URL('../src/client/features/library/PlayerMain.svelte', import.meta.url);

test('the row context menu targets the clicked row and confirms deletion', async () => {
  const source = await readFile(libraryUrl, 'utf8');

  assert.match(source, /import\s*\{[^}]*AlertDialog[^}]*ContextMenu[^}]*\}\s*from\s*'bits-ui'/);
  for (const label of ['添加到播放队列', '打开文件夹', '从本地磁盘中删除']) {
    assert.ok(source.includes(label), `Missing menu item ${label}`);
  }
  assert.match(source, /resolveContextTargets/);
  assert.match(source, /oncontextmenu=\{\(event\) => handleRowContextMenu\(event, track\)\}/);
  assert.match(source, /disabled=\{!canOpenFolder\}/);
  assert.match(source, /contextTargets\.length === 1/);
  assert.match(source, /disabled=\{!canDelete\}/);
  assert.match(source, /<AlertDialog\.Root/);
  assert.match(source, /<AlertDialog\.Title/);
  assert.match(source, /<AlertDialog\.Description/);
  assert.match(source, /<AlertDialog\.Cancel/);
  assert.match(source, /pendingDelete\?\.length/);
  assert.match(source, /系统回收站/);
  assert.match(source, /onAddToQueue/);
  assert.match(source, /onOpenFolder/);
  assert.match(source, /onDeleteTracks/);
  assert.match(source, /canManageFiles/);
  assert.doesNotMatch(source, /from 'electron'|require\('electron'\)|node:fs/);
});

test('multi-select mode owns the right button and shows no context menu', async () => {
  const source = await readFile(libraryUrl, 'utf8');

  assert.match(source, /<ContextMenu\.Trigger disabled=\{selectionMode\}>/);
  assert.match(source, /if \(!targets\.ids\.length\) \{[^}]*event\.preventDefault\(\);/);
  assert.doesNotMatch(source, /ContextMenu\.GroupHeading class="menu-heading">\s*已选/);
});

test('multi-select drives hidden columns through the shared helper', async () => {
  const source = await readFile(libraryUrl, 'utf8');

  assert.match(source, /selectionHiddenColumns/);
  assert.match(source, /if \(enabled\) indexVisibleBeforeSelection = !hidden\.includes\('index'\)/);
  assert.match(source, /hiddenColumnIds\.current = next/);
});

test('the header toggle is a bits-ui Toggle bound to selection mode', async () => {
  const source = await readFile(playerUrl, 'utf8');

  assert.match(source, /import \{ Toggle \} from 'bits-ui'/);
  assert.match(source, /<Toggle\.Root/);
  assert.match(source, /bind:pressed=\{selectionMode\}/);
  assert.doesNotMatch(source, /setSelectionMode/);
});

test('shift selection uses the visible row order and the existing checkbox mode', async () => {
  const source = await readFile(libraryUrl, 'utf8');

  assert.match(source, /rangeIds\(rowOrderIds\(\), selectionAnchorId, targetId\)/);
  assert.match(source, /onpointerdown=\{handleCheckboxPointerDown\}/);
  assert.match(source, /event\.shiftKey/);
  assert.match(source, /onclick=\{\(event\) => handleRowClick\(event, track\.id\)\}/);
  assert.match(source, /onCheckedChange=\{\(checked\) => handleCheckedChange\(track\.id, checked\)\}/);
});

test('PlayerMain wires queue insertion, folder reveal, deletion and host sync', async () => {
  const source = await readFile(playerUrl, 'utf8');

  assert.match(source, /service\.queue\.add\(\{ trackIds, position: \{ kind: 'next' \} \}\)/);
  assert.match(source, /trackFiles\.reveal\(track\)/);
  assert.match(source, /trackFiles\.trash\(targets\)/);
  assert.ok(
    source.indexOf('service.stop()') < source.indexOf('trackFiles.trash(targets)'),
    'The playing file is released before it is moved to the trash',
  );
  assert.match(source, /service\.removeTracks\(removedIds\)/);
  assert.match(source, /librarySync\.notifyRemoved\(result\.paths\)/);
  assert.match(source, /canManageFiles=\{trackFiles\.available\}/);
  assert.match(source, /onAddToQueue=\{addToQueue\}/);
  assert.match(source, /onOpenFolder=\{openFolder\}/);
  assert.match(source, /onDeleteTracks=\{deleteTracks\}/);
  assert.match(source, /onPlay=\{\(index\) => void service\.playLibraryFrom\(index\)\}/);
  assert.match(source, /service\.playAlbum\(indices, index\)/);
  assert.match(source, /current=\{libraryCurrent\}/);
});
