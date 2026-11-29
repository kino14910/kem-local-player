
<script lang="ts">
  import { FileUpload, SegmentedControl } from '@skeletonlabs/skeleton-svelte';
  import AlbumsView from './AlbumsView.svelte';
  import { player, selectFolder, playAt, playAlbum } from './player-store.ts';
  import Icon from './Icon.svelte';
  import PlayingIndicator from './PlayingIndicator.svelte';

  let view = $state<'playlist' | 'albums'>('playlist');

  function changeView({ value }: { value: string | null }) {
    if (value === 'playlist' || value === 'albums') view = value;
  }

  function acceptFolder({ files }: { files: File[] }) {
    if (files.length) void selectFolder(files);
  }

  function formatDuration(seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0) return '--:--';
    const total = Math.round(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secondsPart = String(total % 60).padStart(2, '0');
    return hours > 0
      ? `${hours}:${String(minutes).padStart(2, '0')}:${secondsPart}`
      : `${minutes}:${secondsPart}`;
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
        {$player.tracks.length} 首曲目
      </span>
      <div class="w-fit">
        <FileUpload
          directory
          maxFiles={Number.MAX_SAFE_INTEGER}
          allowDrop={false}
          acceptedFiles={[]}
          onFileAccept={acceptFolder}
        >
          <FileUpload.Trigger>
            <Icon name="folder" size={18} />
            添加音乐文件夹
          </FileUpload.Trigger>
          <FileUpload.HiddenInput />
        </FileUpload>
      </div>
    </div>
  </header>

  {#if $player.tracks.length}
    {#if view === 'playlist'}
      <div class="library table-wrap min-h-0 flex-1" data-testid="playlist-view">
      <table class="table table-zebra">
        <thead>
          <tr>
            <th scope="col" class="index-cell">#</th>
            <th scope="col" class="cover-cell">封面</th>
            <th scope="col">标题</th>
            <th scope="col">专辑</th>
            <th scope="col">艺术家</th>
            <th scope="col" class="duration-cell">时长</th>
          </tr>
        </thead>
        <tbody>
          {#each $player.tracks as track, index (track.id)}
            {const current = $derived(index === $player.current)}
            <tr
              class={['track-row cursor-pointer', { current }]}
              aria-current={current ? 'true' : undefined}
              ondblclick={() => void playAt(index)}
              style:--current-bg={current ? 'color-mix(in srgb, var(--color-primary-500) 12%, transparent)' : undefined}
            >
              <td class="index-cell">
                {#if current}
                  <PlayingIndicator playing={$player.playing} />
                {:else}
                  {index + 1}
                {/if}
              </td>
              <td class="cover-cell">
                {#if track.cover}
                  <img
                    class="cover size-9 rounded-lg object-cover shadow-[inset_0_1px_rgb(255_255_255/0.18)]"
                    src={track.cover}
                    alt="{track.title} 专辑封面"
                    decoding="async"
                  />
                {:else}
                  <span class="cover inline-grid size-9 place-items-center rounded-lg text-white/92 shadow-[inset_0_1px_rgb(255_255_255/0.18)]" data-tone={index % 3} aria-hidden="true">
                    <Icon name="music" size={18} />
                  </span>
                {/if}
              </td>
              <td class="track-cell max-w-64">
                <span
                  class={[
                    'block overflow-hidden text-ellipsis whitespace-nowrap',
                    current
                      ? 'font-bold text-[light-dark(var(--color-primary-600),var(--color-primary-400))]'
                      : 'font-semibold text-[light-dark(var(--color-surface-950),var(--color-surface-50))]'
                  ]}
                  title={track.title}
                >
                  {track.title}
                </span>
              </td>
              <td class="album-cell" title={track.album || undefined}>{track.album || '—'}</td>
              <td class="artist-cell" title={track.artist}>{track.artist}</td>
              <td class="duration-cell">{formatDuration(track.duration)}</td>
            </tr>
          {/each}
        </tbody>
        </table>
      </div>
    {:else}
      <AlbumsView
        tracks={$player.tracks}
        current={$player.current}
        playing={$player.playing}
        onSelect={(index) => void playAt(index)}
        onPlayAlbum={(indices) => void playAlbum(indices)}
      />
    {/if}
  {:else}
    <div class="empty grid flex-1 min-h-72 grid-cols-1 content-center justify-items-center gap-4 px-4 py-8 text-center">
      <span class="empty-icon" aria-hidden="true">
        <Icon name="queue" size={34} />
      </span>
      <h2 class="m-0 text-[1.15rem] font-bold">还没有音乐</h2>
      <p class="max-w-88 text-[0.85rem] leading-[1.6] text-(--muted)">
        选择一个本地音乐文件夹，支持 MP3、FLAC、OGG、Opus、WAV、M4A 等格式，自动读取音频中的 ID3 SYLT 同步歌词。
      </p>
      <div class="w-fit">
        <FileUpload
          directory
          maxFiles={Number.MAX_SAFE_INTEGER}
          allowDrop={false}
          acceptedFiles={[]}
          onFileAccept={acceptFolder}
        >
          <FileUpload.Trigger>
            <Icon name="folder" size={18} />
            选择音乐文件夹
          </FileUpload.Trigger>
          <FileUpload.HiddenInput />
        </FileUpload>
      </div>
    </div>
  {/if}
</section>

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

  @media (prefers-reduced-motion: reduce) {
    :global(.view-switch [data-part='indicator']),
    :global(.view-switch [data-part='item-text']) {
      transition: none;
    }
  }

  .track-row {
    transition: background-color 160ms ease;
  }

  .track-row:hover {
    background-color: color-mix(in srgb, var(--color-primary-500) 8%, transparent);
  }

  .track-row.current {
    background-color: color-mix(in srgb, var(--color-primary-500) 12%, transparent);
  }

  .track-row.current:hover {
    background-color: color-mix(in srgb, var(--color-primary-500) 18%, transparent);
  }

  .index-cell {
    width: 3rem;
    color: var(--muted);
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }

  .cover-cell {
    width: 4rem;
    text-align: center;
  }

  .cover[data-tone='0'] {
    background-image: linear-gradient(135deg, var(--color-primary-400), var(--color-primary-700));
  }

  .cover[data-tone='1'] {
    background-image: linear-gradient(135deg, var(--color-secondary-400), var(--color-secondary-700));
  }

  .cover[data-tone='2'] {
    background-image: linear-gradient(135deg, var(--color-tertiary-400), var(--color-tertiary-700));
  }

  .album-cell {
    max-width: 14rem;
    overflow: hidden;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .artist-cell {
    max-width: 16rem;
    overflow: hidden;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .duration-cell {
    width: 5rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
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

  @media (max-width: 640px) {
    .cover-cell {
      display: none;
    }
  }
</style>
