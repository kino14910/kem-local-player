<script lang="ts">
  import {
    player,
    currentLyric,
    toggle,
    next,
    previous,
    seek,
    setVolume,
    setMuted,
    setFadeEnabled,
    setAutoPlayOnImport,
    observeHostBoot,
  } from './player-store.ts';
  import { readAutoPlayOnImport, readFadeEnabled } from './sdk/settings.ts';
  import type { RuntimeSnapshot } from './shared/protocol.ts';
  import Icon from './Icon.svelte';

  let { snapshot }: { snapshot: RuntimeSnapshot | null } = $props();

  function syncHostBoot() {
    observeHostBoot(snapshot?.bootId);
    setFadeEnabled(readFadeEnabled(snapshot));
    setAutoPlayOnImport(readAutoPlayOnImport(snapshot));
  }

  $effect(syncHostBoot);

  let track = $derived($player.tracks[$player.current]);
  let duration = $derived($player.duration || track?.duration);
  let progress = $derived(
    duration > 0 ? Math.min(100, ($player.position / duration) * 100) : 0,
  );

  function clock(seconds: number) {
    if (!Number.isFinite(seconds)) return '0:00';
    const value = Math.max(0, Math.floor(seconds));
    return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
  }

  function toggleMute() {
    setMuted(!$player.muted);
  }
</script>

<div class="footer">
  <div class="progress-row">
    <span class="clock">{clock($player.position)}</span>
    <input
      class="slider"
      type="range"
      min="0"
      max={duration || 1}
      step="0.1"
      value={$player.position}
      style:--progress="{progress}%"
      aria-label="播放进度"
      disabled={!track || !duration}
      oninput={(event) => seek(Number(event.currentTarget.value))}
    />
    <span class="clock right">{clock(duration)}</span>
  </div>

  <div class="bar">
    <div class="track-info">
      <span class="cover" data-tone={$player.current >= 0 ? $player.current % 3 : 0}>
        {#if track?.cover}
          <img class="cover-image" src={track.cover} alt="{track.title} 专辑封面" decoding="async" />
        {:else}
          <Icon name="music" size={20} />
        {/if}
      </span>
      <div class="meta">
        <p class="title" title={track?.title}>
          {track?.title || '未在播放'}
        </p>
        <p class="subtitle">
          {track ? (currentLyric() ?? ($player.playing ? '播放中' : '已暂停')) : '选择音乐开始播放'}
        </p>
      </div>
    </div>

    <div class="transport">
      <button
        type="button"
        class="icon-btn"
        aria-label="上一首"
        title="上一首"
        disabled={!track}
        onclick={() => void previous()}
      >
        <Icon name="previous" size={24} />
      </button>
      <button
        type="button"
        class="play-btn"
        aria-label={$player.playing ? '暂停' : '播放'}
        title={$player.playing ? '暂停' : '播放'}
        disabled={!track}
        onclick={() => void toggle()}
      >
        <Icon name={$player.playing ? 'pause' : 'play'} size={24} />
      </button>
      <button
        type="button"
        class="icon-btn"
        aria-label="下一首"
        title="下一首"
        disabled={!track}
        onclick={() => void next()}
      >
        <Icon name="next" size={24} />
      </button>
    </div>

    <div class="extras">
      <button
        type="button"
        class="icon-btn"
        aria-label={$player.muted ? '取消静音' : '静音'}
        title={$player.muted ? '取消静音' : '静音'}
        onclick={toggleMute}
      >
        <Icon
          name={$player.muted
            ? 'volumeOff'
            : $player.volume < 0.5
              ? 'volumeDown'
              : 'volumeUp'}
          size={18}
        />
      </button>
      <input
        class="slider volume"
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={$player.volume}
        style:--progress="{$player.volume * 100}%"
        aria-label="音量"
        oninput={(event) => setVolume(Number(event.currentTarget.value))}
      />
    </div>
  </div>
</div>

<style>
  .footer {
    display: flex;
    flex: 1 1 100%;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
  }

  .progress-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .clock {
    flex: none;
    width: 2.6rem;
    color: var(--muted);
    font-size: 0.7rem;
    font-variant-numeric: tabular-nums;
  }

  .clock.right {
    text-align: right;
  }

  .bar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 1rem;
    min-height: 3.5rem;
  }

  .track-info {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-width: 0;
  }

  .cover {
    display: grid;
    flex: none;
    place-items: center;
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 0.55rem;
    color: rgb(255 255 255 / 0.92);
    box-shadow:
      inset 0 1px rgb(255 255 255 / 0.18),
      0 6px 14px -8px rgb(0 0 0 / 0.45);
  }

  .cover-image {
    width: 100%;
    height: 100%;
    border-radius: inherit;
    object-fit: cover;
  }

  .cover[data-tone='0'] {
    background-image: linear-gradient(135deg, var(--color-primary-400), var(--color-primary-700));
  }

  .cover[data-tone='1'] {
    background-image: linear-gradient(
      135deg,
      var(--color-secondary-400),
      var(--color-secondary-700)
    );
  }

  .cover[data-tone='2'] {
    background-image: linear-gradient(
      135deg,
      var(--color-tertiary-400),
      var(--color-tertiary-700)
    );
  }

  .meta {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-width: 0;
  }

  .title,
  .subtitle {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title {
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
    font-size: 0.92rem;
    font-weight: 650;
    line-height: 1.3;
  }

  .subtitle {
    color: var(--muted);
    font-size: 0.72rem;
    line-height: 1.3;
  }

  .transport {
    display: flex;
    align-items: center;
    justify-self: center;
    gap: 0.5rem;
  }

  .icon-btn {
    display: grid;
    place-items: center;
    width: 2.5rem;
    height: 2.5rem;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: inherit;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .icon-btn:hover:not(:disabled) {
    background: light-dark(var(--color-surface-100), var(--color-surface-900));
  }

  .icon-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .play-btn {
    display: grid;
    place-items: center;
    width: 2.5rem;
    height: 2.5rem;
    border: 0;
    border-radius: 9999px;
    background: var(--color-primary-500);
    color: var(--color-primary-contrast-500);
    cursor: pointer;
    box-shadow: 0 8px 18px -10px var(--color-primary-500);
    transition:
      filter 0.15s ease,
      transform 0.15s ease;
  }

  .play-btn:hover:not(:disabled) {
    filter: brightness(1.06);
    transform: scale(1.04);
  }

  .play-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .icon-btn:focus-visible,
  .play-btn:focus-visible {
    outline: 2px solid var(--color-primary-400);
    outline-offset: 2px;
  }

  .extras {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.4rem;
    min-width: 0;
  }

  .slider {
    --progress: 0%;
    flex: 1;
    min-width: 0;
    height: 14px;
    margin: 0;
    appearance: none;
    background: transparent;
    cursor: pointer;
  }

  .slider::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 9999px;
    background: linear-gradient(
      to right,
      var(--color-primary-500) var(--progress),
      light-dark(var(--color-surface-300), var(--color-surface-700)) var(--progress)
    );
  }

  .slider::-webkit-slider-thumb {
    width: 12px;
    height: 12px;
    margin-top: -4px;
    appearance: none;
    border: 0;
    border-radius: 50%;
    background: var(--color-primary-500);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary-500) 18%, transparent);
    transition: transform 0.12s ease;
  }

  .slider:hover::-webkit-slider-thumb {
    transform: scale(1.1);
  }

  .slider:focus-visible {
    outline: 2px solid var(--color-primary-400);
    outline-offset: 4px;
    border-radius: 9999px;
  }

  .slider:disabled {
    cursor: default;
    opacity: 0.45;
  }

  .slider.volume {
    flex: none;
    width: 5.5rem;
  }

  @media (max-width: 820px) {
    .extras {
      display: none;
    }

    .bar {
      grid-template-columns: minmax(0, 1fr) auto;
    }
  }

  @media (max-width: 520px) {
    .clock {
      width: 2.2rem;
    }

    .cover {
      width: 3rem;
      height: 3rem;
    }
  }
</style>
