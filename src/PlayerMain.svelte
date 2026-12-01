
<script lang="ts">
  import { SegmentedControl } from '@skeletonlabs/skeleton-svelte';
  import AlbumsView from './AlbumsView.svelte';
  import MusicDirectoryDialog from './MusicDirectoryDialog.svelte';
  import PlaylistSearch from './PlaylistSearch.svelte';
  import PlaylistView from './PlaylistView.svelte';
  import { getPlayerScope } from './player-store.ts';
  import Icon from './Icon.svelte';
  import type { DeleteTracksResult } from './playlist-actions.ts';

  const { player, service, trackFiles, librarySync } = getPlayerScope();

  let view = $state<'playlist' | 'albums'>('playlist');
  let directoryDialogOpen = $state(false);
  let searchQuery = $state('');

  function changeView({ value }: { value: string | null }) {
    if (value === 'playlist' || value === 'albums') view = value;
  }

  async function addToQueue(trackIds: string[]) {
    await service.queue.add({ trackIds, position: { kind: 'next' } });
  }

  async function openFolder(trackId: string) {
    const track = $player.tracks.find((entry) => entry.id === trackId);
    if (!track) throw new Error('歌曲不在当前曲库中');
    await trackFiles.reveal(track);
  }

  async function deleteTracks(trackIds: string[]): Promise<DeleteTracksResult> {
    const ids = new Set(trackIds);
    const targets = $player.tracks.filter((track) => ids.has(track.id));
    // Release the media handle before Windows moves the playing file to trash.
    const current = $player.current >= 0 ? $player.tracks[$player.current] : undefined;
    if (current && ids.has(current.id)) await service.stop();
    const result = await trackFiles.trash(targets);
    const removedIds = [...new Set(result.removed.map((track) => track.id))];
    if (removedIds.length) {
      await service.removeTracks(removedIds);
      void librarySync.notifyRemoved(result.paths);
    }
    return {
      removedIds,
      missingCount: new Set(result.missingIds).size,
      failures: [...new Map(result.failures.map((failure) => [failure.trackId, failure])).values()].map(
        ({ trackId, title, message }) => ({
          trackId,
          title,
          message,
        }),
      ),
    };
  }
</script>

<section class="flex h-full min-h-0 flex-col gap-4">
  <header class="flex flex-wrap items-center justify-between gap-4 max-[760px]:flex-col max-[760px]:items-start max-[760px]:gap-3">
    <div class="w-fit">
      <SegmentedControl class="view-switch" value={view} onValueChange={changeView} name="library-view">
        <SegmentedControl.Label class="sr-only">音乐库视图</SegmentedControl.Label>
        <SegmentedControl.Control>
          <SegmentedControl.Indicator />
          <SegmentedControl.Item value="playlist">
            <SegmentedControl.ItemText class="inline-flex items-center gap-2">
              <Icon name="queue" size={16} />
              播放列表
            </SegmentedControl.ItemText>
            <SegmentedControl.ItemHiddenInput />
          </SegmentedControl.Item>
          <SegmentedControl.Item value="albums">
            <SegmentedControl.ItemText class="inline-flex items-center gap-2">
              <Icon name="album" size={16} />
              专辑
            </SegmentedControl.ItemText>
            <SegmentedControl.ItemHiddenInput />
          </SegmentedControl.Item>
        </SegmentedControl.Control>
      </SegmentedControl>
    </div>

    <div class="flex flex-none items-center gap-4 max-[760px]:w-full max-[760px]:justify-between">
      <span class="text-[0.8rem] tabular-nums text-(--muted)">
        {$player.tracks.length} 首曲目 · {$player.musicDirectories.length} 个目录
      </span>
      <button
        type="button"
        class="directory-trigger"
        onclick={() => (directoryDialogOpen = true)}
      >
        <Icon name="folder" size={18} />
        管理音乐目录
      </button>
    </div>
  </header>

  {#if $player.tracks.length}
    {#if view === 'playlist'}
      <div class="flex min-h-0 flex-1 flex-col gap-3" data-testid="playlist-pane">
        <PlaylistSearch value={searchQuery} onValueChange={(value) => (searchQuery = value)} />
        <PlaylistView
          tracks={$player.tracks}
          current={$player.current}
          playing={$player.playing}
          {searchQuery}
          canManageFiles={trackFiles.available}
          onPlay={(index) => void service.playAt(index)}
          onAddToQueue={addToQueue}
          onOpenFolder={openFolder}
          onDeleteTracks={deleteTracks}
        />
      </div>
    {:else}
      <AlbumsView
        tracks={$player.tracks}
        current={$player.current}
        playing={$player.playing}
        onSelect={(index) => void service.playAt(index)}
        onPlayAlbum={(indices) => void service.playAlbum(indices)}
      />
    {/if}
  {:else}
    <div class="empty grid flex-1 min-h-72 grid-cols-1 content-center justify-items-center gap-4 px-4 py-8 text-center">
      <span class="empty-icon" aria-hidden="true">
        <Icon name="queue" size={34} />
      </span>
      <h2 class="m-0 text-[1.15rem] font-bold">还没有音乐</h2>
      <p class="max-w-88 text-[0.85rem] leading-[1.6] text-(--muted)">
        添加本地音乐目录，支持 MP3、FLAC、OGG、Opus、WAV、M4A 等格式，自动读取音频中的 ID3 SYLT 同步歌词。
      </p>
      <button
        type="button"
        class="directory-trigger"
        onclick={() => (directoryDialogOpen = true)}
      >
        <Icon name="folder" size={18} />
        管理音乐目录
      </button>
    </div>
  {/if}
</section>

<MusicDirectoryDialog
  bind:open={directoryDialogOpen}
  directories={$player.musicDirectories}
  onOpenChange={(open) => (directoryDialogOpen = open)}
  onAddDirectory={(files) => service.addMusicDirectory(files)}
  onRemoveDirectory={(id) => service.removeMusicDirectory(id)}
/>

<style>
  :global(.view-switch [data-part='control']) {
    position: relative;
    display: inline-flex;
    gap: 0.25rem;
    padding: 0.25rem;
    border: 1px solid light-dark(var(--color-surface-200), var(--color-surface-800));
    border-radius: 0.75rem;
    background: light-dark(var(--color-surface-100), var(--color-surface-900));
  }

  :global(.view-switch [data-part='indicator']) {
    position: absolute;
    border-radius: 0.55rem;
    background: var(--color-primary-500);
    box-shadow: 0 4px 12px -6px var(--color-primary-500);
    transition: top 180ms ease, left 180ms ease, width 180ms ease, height 180ms ease;
  }

  :global(.view-switch [data-part='item']) {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    border-radius: 0.55rem;
    cursor: pointer;
    user-select: none;
  }

  :global(.view-switch [data-part='item-text']) {
    padding: 0.45rem 0.75rem;
    color: var(--muted);
    font-size: 0.8rem;
    font-weight: 650;
    white-space: nowrap;
    transition: color 150ms ease;
  }

  :global(.view-switch [data-part='item']:hover [data-part='item-text']) {
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
  }

  :global(.view-switch [data-part='item-text'][data-state='checked']) {
    color: var(--color-primary-contrast-500);
  }

  :global(.view-switch [data-part='item']:has(input:focus-visible)) {
    outline: 2px solid var(--color-primary-500);
    outline-offset: 2px;
  }

  :global(.view-switch [data-part='item-hidden-input']) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .directory-trigger {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.45rem;
    padding: 0.5rem 0.85rem;
    border: 1px solid light-dark(var(--color-surface-200), var(--color-surface-700));
    border-radius: 0.75rem;
    background: light-dark(var(--color-surface-50), var(--color-surface-900));
    color: light-dark(var(--color-surface-800), var(--color-surface-100));
    font-size: 0.8rem;
    font-weight: 650;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
  }

  .directory-trigger:hover {
    border-color: var(--color-primary-500);
    background: color-mix(in srgb, var(--color-primary-500) 10%, transparent);
    color: light-dark(var(--color-primary-700), var(--color-primary-300));
  }

  .directory-trigger:focus-visible {
    outline: 2px solid var(--color-primary-500);
    outline-offset: 2px;
  }

  .empty-icon {
    display: grid;
    place-items: center;
    width: 5rem;
    height: 5rem;
    border: 1px solid light-dark(var(--color-surface-200), var(--color-surface-800));
    border-radius: 9999px;
    background: light-dark(var(--color-surface-100), var(--color-surface-900));
    color: light-dark(var(--color-primary-600), var(--color-primary-400));
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.view-switch [data-part='indicator']),
    :global(.view-switch [data-part='item-text']),
    .directory-trigger {
      transition: none;
    }
  }
</style>
