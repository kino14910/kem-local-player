<script lang="ts">
  import { ScrollArea } from 'bits-ui';
  import type { Album } from './albums.ts';
  import { groupAlbums } from './albums.ts';
  import type { Track } from './player-store.ts';
  import Icon from './Icon.svelte';
  import PlayingIndicator from './PlayingIndicator.svelte';

  let {
    tracks,
    current,
    playing,
    onSelect,
    onPlayAlbum,
  }: {
    tracks: Track[];
    current: number;
    playing: boolean;
    onSelect: (index: number) => void;
    onPlayAlbum: (indices: number[]) => void;
  } = $props();

  let albums = $derived(groupAlbums(tracks));
  let selectedId = $state<string | null>(null);
  let selected = $derived(albums.find((album) => album.id === selectedId) ?? albums[0]);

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

  function isCurrent(album: Album) {
    return album.tracks.some(({ index }) => index === current);
  }

  function playAlbum(album: Album) {
    onPlayAlbum(album.tracks.map(({ index }) => index));
  }
</script>

{#snippet verticalScrollbar()}
  <ScrollArea.Scrollbar orientation="vertical" class="album-scrollbar">
    <ScrollArea.Thumb class="album-scrollbar-thumb" />
  </ScrollArea.Scrollbar>
{/snippet}

<div class="album-workspace" data-testid="album-workspace">
  <section class="album-panel album-browser" aria-labelledby="album-library-title">
    <header class="panel-header">
      <div>
        <h2 id="album-library-title">全部专辑</h2>
      </div>
      <span class="panel-count">{albums.length} 张专辑</span>
    </header>

    <ScrollArea.Root class="album-scroll" type="hover">
      <ScrollArea.Viewport class="album-viewport">
        {#if albums.length}
          <div class="album-grid" data-testid="album-grid" aria-label="专辑列表">
            {#each albums as album, index (album.id)}
              {@const active = isCurrent(album)}
              <article class={['album-card', { selected: selected?.id === album.id }]}>
                <button
                  type="button"
                  class="album-open"
                  aria-label={`查看专辑：${album.title}`}
                  aria-pressed={selected?.id === album.id}
                  onclick={() => (selectedId = album.id)}
                ></button>
                <div class="album-cover-wrap">
                  <span class="album-cover" data-tone={index % 3}>
                    {#if album.cover}
                      <img src={album.cover} alt="" loading="lazy" decoding="async" />
                    {:else}
                      <Icon name="album" size={42} />
                    {/if}
                    {#if active}
                      <span class="card-playing" aria-label="包含正在播放的曲目">
                        <PlayingIndicator {playing} />
                      </span>
                    {/if}
                  </span>
                  <button
                    type="button"
                    class="album-play"
                    aria-label={`播放全部：${album.title}`}
                    title="播放全部"
                    onclick={() => playAlbum(album)}
                  >
                    <Icon name="play" size={18} />
                  </button>
                </div>
                <span class="album-meta">
                  <span class="album-title" title={album.title}>{album.title}</span>
                  <span class="album-artist" title={album.artist}>{album.artist}</span>
                  <span class="album-track-count">{album.tracks.length} 首曲目</span>
                </span>
              </article>
            {/each}
          </div>
        {:else}
          <div class="panel-empty">
            <Icon name="album" size={36} />
            <p>还没有可显示的专辑</p>
          </div>
        {/if}
      </ScrollArea.Viewport>
      {@render verticalScrollbar()}
    </ScrollArea.Root>
  </section>

  <section class="album-panel album-detail" aria-labelledby="selected-album-title" data-testid="album-detail">
    {#if selected}
      {@const active = isCurrent(selected)}
      <header class="album-detail-header">
        <span class="album-cover detail-cover" data-tone="0" aria-hidden="true">
          {#if selected.cover}
            <img src={selected.cover} alt="" decoding="async" />
          {:else}
            <Icon name="album" size={30} />
          {/if}
        </span>
        <div class="detail-copy">
          <p class="panel-eyebrow">当前专辑</p>
          <h2 id="selected-album-title" title={selected.title}>{selected.title}</h2>
          <p title={selected.artist}>
            {selected.artist} · {selected.tracks.length} 首曲目 · {formatDuration(selected.duration)}
          </p>
        </div>
        {#if active}
          <span class="detail-playing" aria-label="此专辑中有曲目正在播放">
            <PlayingIndicator {playing} />
          </span>
        {/if}
        <button type="button" class="play-album" onclick={() => playAlbum(selected)}>
          <Icon name="play" size={16} />
          <span>播放全部</span>
        </button>
      </header>

      <ScrollArea.Root class="album-scroll track-scroll" type="hover">
        <ScrollArea.Viewport class="album-viewport">
          <ol class="album-tracks" aria-label="{selected.title} 的曲目">
            {#each selected.tracks as { track, index }, position (track.id)}
              {const currentTrack = $derived(index === current)}
              <li>
                <button
                  type="button"
                  class={['album-track', { current: currentTrack }]}
                  aria-current={currentTrack ? 'true' : undefined}
                  onclick={() => onSelect(index)}
                >
                  <span class="track-number" aria-hidden="true">
                    {#if currentTrack}
                      <PlayingIndicator {playing} />
                    {:else}
                      {position + 1}
                    {/if}
                  </span>
                  <span class="track-copy">
                    <span class="track-title" title={track.title}>{track.title}</span>
                    <span class="track-artist" title={track.artist}>{track.artist}</span>
                  </span>
                  <span class="track-duration">{formatDuration(track.duration)}</span>
                </button>
              </li>
            {/each}
          </ol>
        </ScrollArea.Viewport>
        {@render verticalScrollbar()}
      </ScrollArea.Root>
    {:else}
      <div class="panel-empty detail-empty">
        <Icon name="album" size={40} />
        <p>选择一个专辑以查看歌曲</p>
      </div>
    {/if}
  </section>
</div>

<style>
  .album-workspace {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
    gap: 1rem;
    min-height: 0;
  }

  .album-panel {
    display: flex;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid light-dark(var(--color-surface-200), var(--color-surface-800));
    border-radius: var(--radius-container, 1rem);
    background: light-dark(var(--color-surface-50), var(--color-surface-900));
  }

  .panel-header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.9rem 1rem;
    border-bottom: 1px solid light-dark(var(--color-surface-200), var(--color-surface-800));
  }

  .panel-header h2,
  .album-detail-header h2 {
    margin: 0;
    overflow: hidden;
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
    font-size: 0.98rem;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .panel-eyebrow {
    margin: 0 0 0.2rem;
    color: var(--accent);
    font-size: 0.62rem;
    font-weight: 700;
    letter-spacing: 0.13em;
  }

  .panel-count {
    flex: none;
    color: var(--muted);
    font-size: 0.72rem;
    font-variant-numeric: tabular-nums;
  }

  :global(.album-scroll) {
    position: relative;
    min-height: 0;
    flex: 1;
    overflow: hidden;
  }

  :global(.album-scroll [data-scroll-area-viewport]) {
    height: 100%;
    padding: 1rem 0.7rem 1rem 1rem;
  }

  :global(.album-scrollbar) {
    display: flex;
    width: 10px;
    padding: 2px;
    touch-action: none;
    user-select: none;
    transition: opacity 160ms ease;
  }

  :global(.album-scrollbar[data-state='hidden']) {
    opacity: 0;
  }

  :global(.album-scrollbar-thumb) {
    flex: 1;
    border-radius: 9999px;
    background: color-mix(in srgb, var(--color-surface-500, #64748b) 46%, transparent);
  }

  .album-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 8.6rem), 1fr));
    align-content: start;
    gap: 0.85rem;
  }

  .album-card {
    position: relative;
    min-width: 0;
    overflow: hidden;
    border: 1px solid light-dark(var(--color-surface-200), var(--color-surface-800));
    border-radius: calc(var(--radius-container, 0.75rem) - 0.15rem);
    background: light-dark(var(--color-surface-100), var(--color-surface-950));
    transition:
      border-color 160ms ease,
      box-shadow 160ms ease,
      transform 160ms ease;
  }

  .album-card:hover {
    border-color: color-mix(in srgb, var(--color-primary-500) 42%, transparent);
    transform: translateY(-2px);
  }

  .album-card.selected {
    border-color: color-mix(in srgb, var(--color-primary-500) 72%, transparent);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-primary-500) 30%, transparent);
  }

  .album-open {
    position: absolute;
    z-index: 1;
    inset: 0;
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  .album-cover-wrap {
    position: relative;
    width: 100%;
  }

  .album-cover {
    position: relative;
    display: grid;
    width: 100%;
    aspect-ratio: 1;
    flex: none;
    place-items: center;
    overflow: hidden;
    color: rgb(255 255 255 / 92%);
    box-shadow: inset 0 1px rgb(255 255 255 / 0.18);
  }

  .album-cover[data-tone='0'] {
    background-image: linear-gradient(135deg, var(--color-primary-400), var(--color-primary-700));
  }

  .album-cover[data-tone='1'] {
    background-image: linear-gradient(135deg, var(--color-secondary-400), var(--color-secondary-700));
  }

  .album-cover[data-tone='2'] {
    background-image: linear-gradient(135deg, var(--color-tertiary-400), var(--color-tertiary-700));
  }

  .album-cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform 220ms ease;
  }

  .album-card:hover .album-cover img {
    transform: scale(1.04);
  }

  .album-meta {
    display: flex;
    height: 4.5rem;
    min-width: 0;
    flex-direction: column;
    padding: 0.5rem 0.75rem;
  }

  .album-title,
  .album-artist {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .album-title {
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
    font-size: 0.86rem;
    font-weight: 700;
  }

  .album-artist {
    margin-top: 0.18rem;
    color: var(--muted);
    font-size: 0.72rem;
  }

  .album-track-count {
    margin-top: auto;
    color: var(--muted);
    font-size: 0.66rem;
    font-variant-numeric: tabular-nums;
  }

  .album-play {
    position: absolute;
    z-index: 2;
    right: 0.6rem;
    bottom: 0.6rem;
    display: grid;
    width: 2.35rem;
    height: 2.35rem;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 9999px;
    background: var(--color-primary-500);
    color: var(--color-primary-contrast-500);
    box-shadow: 0 7px 18px -7px rgb(0 0 0 / 0.7);
    cursor: pointer;
    opacity: 0;
    transform: translateY(4px);
    transition:
      opacity 160ms ease,
      transform 160ms ease,
      filter 160ms ease;
  }

  .album-card:hover .album-play,
  .album-card:focus-within .album-play {
    opacity: 1;
    transform: translateY(0);
  }

  .album-play:hover {
    filter: brightness(1.08);
  }

  .card-playing {
    position: absolute;
    top: 0.6rem;
    left: 0.6rem;
    display: grid;
    min-width: 2rem;
    height: 1.9rem;
    place-items: center;
    padding: 0 0.55rem;
    border-radius: 9999px;
    background: rgb(0 0 0 / 62%);
  }

  .album-detail-header {
    display: flex;
    flex: none;
    align-items: center;
    gap: 0.8rem;
    padding: 0.9rem 1rem;
    border-bottom: 1px solid light-dark(var(--color-surface-200), var(--color-surface-800));
  }

  .detail-cover {
    width: 3.7rem;
    flex: none;
    border-radius: calc(var(--radius-base, 0.5rem) - 0.05rem);
  }

  .detail-copy {
    min-width: 0;
    flex: 1;
  }

  .detail-copy > p:last-child {
    margin: 0.25rem 0 0;
    overflow: hidden;
    color: var(--muted);
    font-size: 0.7rem;
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .detail-playing {
    display: grid;
    width: 1.9rem;
    height: 1.9rem;
    flex: none;
    place-items: center;
    border-radius: 9999px;
    background: color-mix(in srgb, var(--color-primary-500) 13%, transparent);
  }

  .play-album {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    min-height: 2.25rem;
    padding: 0 0.75rem;
    border: 0;
    border-radius: 9999px;
    background: var(--color-primary-500);
    color: var(--color-primary-contrast-500);
    font-size: 0.74rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
    transition: filter 150ms ease;
  }

  .play-album:hover {
    filter: brightness(1.07);
  }

  :global(.track-scroll [data-scroll-area-viewport]) {
    padding: 0.65rem 0.7rem 1rem 0.65rem;
  }

  .album-tracks {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .album-track {
    display: grid;
    width: 100%;
    grid-template-columns: 1.8rem minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.65rem;
    padding: 0.62rem 0.7rem;
    border-radius: var(--radius-base, 0.5rem);
    color: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 150ms ease;
  }

  .album-track:hover {
    background: color-mix(in srgb, var(--color-primary-500) 8%, transparent);
  }

  .album-track.current {
    background: color-mix(in srgb, var(--color-primary-500) 13%, transparent);
  }

  .track-number {
    display: grid;
    place-items: center;
    color: var(--muted);
    font-size: 0.72rem;
    font-variant-numeric: tabular-nums;
  }

  .track-copy {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 0.15rem;
  }

  .track-title,
  .track-artist {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .track-title {
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
    font-size: 0.82rem;
    font-weight: 650;
  }

  .album-track.current .track-title {
    color: light-dark(var(--color-primary-600), var(--color-primary-400));
  }

  .track-artist,
  .track-duration {
    color: var(--muted);
    font-size: 0.68rem;
  }

  .track-duration {
    font-variant-numeric: tabular-nums;
  }

  .album-open:focus-visible,
  .album-play:focus-visible,
  .play-album:focus-visible,
  .album-track:focus-visible {
    outline: 2px solid var(--color-primary-500);
    outline-offset: 2px;
  }

  .album-open:focus-visible {
    outline-offset: -2px;
  }

  .album-play:focus-visible {
    opacity: 1;
    transform: translateY(0);
  }

  .panel-empty {
    display: grid;
    min-height: 14rem;
    place-content: center;
    justify-items: center;
    gap: 0.75rem;
    color: var(--muted);
    text-align: center;
  }

  .panel-empty p {
    margin: 0;
    font-size: 0.82rem;
  }

  .detail-empty {
    min-height: 0;
    flex: 1;
  }

  @media (hover: none) {
    .album-play {
      opacity: 1;
      transform: none;
    }
  }

  @media (max-width: 760px) {
    .album-workspace {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(13rem, 0.85fr) minmax(15rem, 1.15fr);
    }

    .album-grid {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 7.8rem), 1fr));
    }
  }

  @media (max-width: 480px) {
    .detail-cover,
    .detail-playing {
      display: none;
    }

    .album-detail-header {
      gap: 0.55rem;
      padding: 0.75rem;
    }

    .play-album {
      width: 2.25rem;
      padding: 0;
    }

    .play-album span {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .album-card,
    .album-cover img,
    .album-play {
      transition: none;
    }

    .album-card:hover,
    .album-card:hover .album-cover img {
      transform: none;
    }
  }
</style>
