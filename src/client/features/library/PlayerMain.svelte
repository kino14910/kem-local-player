<script lang='ts'>
  import { SegmentedControl } from '@skeletonlabs/skeleton-svelte';
  import { Toggle } from 'bits-ui';
  import AlbumsView from './AlbumsView.svelte';
  import LibrarySearch from './LibrarySearch.svelte';
  import LibraryView from './LibraryView.svelte';
  import MusicDirectoryDialog from '../music-directories/MusicDirectoryDialog.svelte';
  import { getPlayerScope } from '../../state/player-store.ts';
  import Icon from '../../components/ui/Icon.svelte';
  import type { DeleteTracksResult } from './playlist-actions.ts';

  const { player, service, trackFiles, librarySync } = getPlayerScope();

  let view = $state<'library' | 'albums'>('library');
  let directoryDialogOpen = $state(false);
  let searchQuery = $state('');
  let selectionMode = $state(false);
  let showLibraryTools = $derived(view === 'library' && $player.tracks.length > 0);
  let currentTrackId = $derived($player.queue[$player.current]?.track.id ?? null);
  let libraryCurrent = $derived(
    currentTrackId ? $player.tracks.findIndex((track) => track.id === currentTrackId) : -1,
  );

  const directoryButtonClass = [
    'btn preset-filled-brand flex-none gap-[0.45rem]',
    'rounded-md px-[0.85rem] py-2 text-[0.8rem] font-medium',
  ].join(' ');

  function changeView({ value }: { value: string | null }) {
    if (value !== 'library' && value !== 'albums') return;
    view = value;
    if (value !== 'library') selectionMode = false;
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
    const current = libraryCurrent >= 0 ? $player.tracks[libraryCurrent] : undefined;
    if (current && ids.has(current.id)) await service.stop();
    const result = await trackFiles.trash(targets);
    const removedIds = [...new Set(result.removed.map((track) => track.id))];
    if (removedIds.length) {
      await service.removeTracks(removedIds);
      void librarySync.notifyRemoved(result.paths);
      if (!$player.tracks.length) selectionMode = false;
    }
    return {
      removedIds,
      missingCount: new Set(result.missingIds).size,
      failures: [
        ...new Map(
          result.failures.map((failure) => [failure.trackId, failure]),
        ).values(),
      ].map(({ trackId, title, message }) => ({
        trackId,
        title,
        message,
      })),
    };
  }
</script>

<section class='flex h-full min-h-0 flex-col gap-4'>
  <header class='flex flex-wrap items-center justify-between gap-4 max-[760px]:flex-col max-[760px]:items-stretch max-[760px]:gap-3'>
    <div class='flex w-fit max-[760px]:w-full gap-2 items-center'>
      <SegmentedControl value={view} onValueChange={changeView} name='library-view'>
        <SegmentedControl.Label class='sr-only'>音乐库视图</SegmentedControl.Label>
        <SegmentedControl.Control
          class='view-switch gap-1 p-1 rounded-xl
            bg-[light-dark(var(--color-surface-100),var(--color-surface-900))]
          '
        >
          <SegmentedControl.Indicator
            class='
              bg-(--color-primary-500)
              shadow-[0_4px_12px_-6px_var(--color-primary-500)]
              transition-[top,left,width,height] duration-180 ease-[ease]
            '
          />

          <SegmentedControl.Item value='library'>
            <SegmentedControl.ItemText>
              <Icon name='music2' size={16} />音乐库
            </SegmentedControl.ItemText>
            <SegmentedControl.ItemHiddenInput />
          </SegmentedControl.Item>

          <SegmentedControl.Item value='albums'>
            <SegmentedControl.ItemText>
              <Icon name='album' size={16} />专辑
            </SegmentedControl.ItemText>
            <SegmentedControl.ItemHiddenInput />
          </SegmentedControl.Item>
        </SegmentedControl.Control>
      </SegmentedControl>

      {#if showLibraryTools}
        <Toggle.Root
          class='select-toggle inline-flex size-10 items-center justify-center rounded-[9px] bg-background-alt transition-all hover:bg-muted active:scale-[0.98] active:bg-dark-10 data-[state=off]:text-foreground-alt data-[state=on]:bg-muted data-[state=on]:text-foreground active:data-[state=on]:bg-dark-10'
          bind:pressed={selectionMode}
          aria-label='多选模式'
          title='多选模式'
        >
          <Icon name='checkList' size={24} />
        </Toggle.Root>
      {/if}
    </div>

    {#if showLibraryTools}
      <div
        class='header-search min-w-0 max-[760px]:order-last max-[760px]:w-full max-[760px]:flex-none'
      >
        <LibrarySearch
          value={searchQuery}
          onValueChange={(value) => (searchQuery = value)}
        />
      </div>
    {/if}

    <div
      class='flex flex-none items-center gap-4 max-[760px]:w-full max-[760px]:justify-between'
    >
      <span class='text-[0.8rem] tabular-nums text-(--muted)'>
        {$player.tracks.length} 首曲目 · {$player.musicDirectories.length} 个目录
      </span>
      <button
        type='button'
        class={directoryButtonClass}
        onclick={() => (directoryDialogOpen = true)}
      >
        <Icon name='folder' size={18} />
        管理音乐目录
      </button>
    </div>
  </header>

  {#if $player.tracks.length}
    {#if view === 'library'}
      <div
        class='flex min-h-0 flex-1 flex-col gap-3'
        data-testid='library-pane'
      >
        <LibraryView
          tracks={$player.tracks}
          current={libraryCurrent}
          playing={$player.playing}
          {searchQuery}
          bind:selectionMode
          canManageFiles={trackFiles.available}
          onPlay={(index) => void service.playLibraryFrom(index)}
          onAddToQueue={addToQueue}
          onOpenFolder={openFolder}
          onDeleteTracks={deleteTracks}
        />
      </div>
    {:else}
      <AlbumsView
        tracks={$player.tracks}
        current={libraryCurrent}
        playing={$player.playing}
        onSelect={({ indices, index }) => void service.playAlbum(indices, index)}
        onPlayAlbum={(indices) => void service.playAlbum(indices)}
      />
    {/if}
  {:else}
    <div
      class='empty grid flex-1 min-h-72 grid-cols-1 content-center justify-items-center gap-4 px-4 py-8 text-center'
    >
      <span
        class='grid size-20 place-items-center rounded-full border border-[light-dark(var(--color-surface-200),var(--color-surface-800))] bg-[light-dark(var(--color-surface-100),var(--color-surface-900))] text-[light-dark(var(--color-primary-600),var(--color-primary-400))]'
        aria-hidden='true'
      >
        <Icon name='queue' size={34} />
      </span>
      <h2 class='m-0 text-[1.15rem] font-bold'>还没有音乐</h2>
      <p class='max-w-88 text-[0.85rem] leading-[1.6] text-(--muted)'>
        添加本地音乐目录，支持 MP3、FLAC、OGG、Opus、WAV、M4A
        等格式，自动读取音频中的 ID3 SYLT 同步歌词。
      </p>
      <button
        type='button'
        class={directoryButtonClass}
        onclick={() => (directoryDialogOpen = true)}
      >
        <Icon name='folder' size={18} />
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
  :global(.view-switch [data-part='item']) {
    border-radius: 0.55rem;
    cursor: pointer;
    user-select: none;
  }

  :global(.view-switch [data-part='item-text']) {
    display: inline-flex;
  }

  :global(.view-switch [data-part='item-text'][data-state='checked']) {
    color: var(--color-primary-contrast-500);
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.view-switch [data-part='indicator']),
    :global(.view-switch [data-part='item-text']),
    :global(.select-toggle) {
      transition: none;
    }
  }
</style>
