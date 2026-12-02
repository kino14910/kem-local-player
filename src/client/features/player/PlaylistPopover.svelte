<script lang="ts">
  import { Popover } from 'bits-ui';
  import { formatClock } from '../../utils/format-time.ts';
  import Icon from '../../components/ui/Icon.svelte';
  import PlayingIndicator from '../../components/ui/PlayingIndicator.svelte';
  import { getPlayerScope } from '../../state/player-store.ts';

  const { player, service } = getPlayerScope();

  let open = $state(false);
  let queue = $derived($player.queue);
  let current = $derived($player.current);

  const focusOutline =
    'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-[1px] focus-visible:outline-(--color-primary-400)';
  const actionClass = [
    'h-[1.8rem] w-6 cursor-pointer rounded-[0.35rem] bg-transparent text-(--muted) text-[0.82rem]',
    'hover:not-disabled:bg-[light-dark(var(--color-surface-200),var(--color-surface-700))]',
    'hover:not-disabled:text-inherit disabled:cursor-default disabled:opacity-30',
    focusOutline,
  ].join(' ');
</script>

<Popover.Root bind:open>
  <Popover.Trigger
    class="grid size-10 cursor-pointer place-items-center rounded-full bg-transparent text-inherit transition-colors duration-150 ease-[ease] hover:bg-[light-dark(var(--color-surface-100),var(--color-surface-900))] data-[state=open]:bg-[light-dark(var(--color-surface-100),var(--color-surface-900))] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-primary-400)"
    aria-label="播放列表"
    title="播放列表"
    data-testid="playlist-trigger"
  >
    <Icon name="queue" size={18} />
  </Popover.Trigger>

  <Popover.Portal>
    <Popover.Content
      class="z-80 flex max-h-[min(28rem,calc(100vh_-_5rem))] w-[min(24rem,calc(100vw_-_1.5rem))] flex-col overflow-hidden rounded-[0.9rem] border border-[light-dark(var(--color-surface-200),var(--color-surface-700))] bg-[light-dark(var(--color-surface-50),var(--color-surface-900))] text-[light-dark(var(--color-surface-950),var(--color-surface-50))] shadow-[0_24px_60px_-28px_rgb(0_0_0/0.65)] outline-none"
      side="top"
      align="end"
      sideOffset={12}
      data-testid="playlist-popover"
    >
      <header class="flex flex-none items-center justify-between gap-3 border-b border-[light-dark(var(--color-surface-200),var(--color-surface-800))] px-[0.9rem] py-3">
        <div>
          <h2 class="m-0 text-[0.9rem] font-[750]">播放列表</h2>
          <p class="m-0 mt-[0.15rem] text-(--muted) text-[0.7rem] tabular-nums">
            {queue.length} 首 · 第 {current >= 0 ? current + 1 : 0} 首正在播放
          </p>
        </div>
        <Popover.Close
          class="grid size-[1.8rem] cursor-pointer flex-none place-items-center rounded-full bg-transparent text-(--muted) hover:bg-[light-dark(var(--color-surface-100),var(--color-surface-800))] hover:text-inherit {focusOutline}"
          aria-label="关闭播放列表"
        >
          <Icon name="close" size={16} />
        </Popover.Close>
      </header>

      <div class="min-h-0 overflow-y-auto p-[0.35rem]">
        {#if queue.length}
          {#each queue as entry, index (entry.id)}
            {@const isCurrent = index === current}
            <div
              class={[
                'flex items-center gap-1 rounded-[0.55rem]',
                isCurrent
                  ? 'bg-[color-mix(in_srgb,var(--color-primary-500)_13%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary-500)_13%,transparent)]'
                  : 'hover:bg-[light-dark(var(--color-surface-100),var(--color-surface-800))]',
              ]}
              data-testid="queue-row"
              data-index={index}
              aria-current={isCurrent ? 'true' : undefined}
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 cursor-pointer items-center gap-[0.6rem] bg-transparent px-[0.5rem] py-[0.45rem] text-left text-inherit {focusOutline}"
                title={`播放 ${entry.track.title}`}
                onclick={() => void service.playQueueAt(index)}
              >
                <span class="grid w-[1.4rem] flex-none place-items-center text-(--muted) text-[0.72rem] tabular-nums" aria-hidden="true">
                  {#if isCurrent}
                    <PlayingIndicator playing={$player.playing} />
                  {:else}
                    {index + 1}
                  {/if}
                </span>
                <span class="flex min-w-0 flex-1 flex-col gap-[0.1rem]">
                  <span
                    class={[
                      'overflow-hidden text-ellipsis whitespace-nowrap text-[0.78rem] font-[650]',
                      isCurrent &&
                        'text-[light-dark(var(--color-primary-600),var(--color-primary-400))]',
                    ]}
                  >
                    {entry.track.title}
                  </span>
                  <span class="overflow-hidden text-ellipsis whitespace-nowrap text-(--muted) text-[0.68rem]">
                    {entry.track.artist}
                  </span>
                </span>
                <span class="flex-none text-(--muted) text-[0.68rem] tabular-nums">
                  {formatClock(entry.track.duration, '--:--')}
                </span>
              </button>
              <div class="flex flex-none pr-[0.25rem]">
                <button
                  type="button"
                  class={actionClass}
                  aria-label={`上移 ${entry.track.title}`}
                  title="上移"
                  disabled={index === 0}
                  onclick={() => void service.queue.moveByIndex(index, index - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  class={actionClass}
                  aria-label={`下移 ${entry.track.title}`}
                  title="下移"
                  disabled={index === queue.length - 1}
                  onclick={() => void service.queue.moveByIndex(index, index + 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  class="{actionClass} hover:not-disabled:text-[light-dark(var(--color-error-600),var(--color-error-400))]"
                  aria-label={`从播放列表移除 ${entry.track.title}`}
                  title="从播放列表移除"
                  onclick={() => void service.queue.removeAt(index)}
                >
                  ×
                </button>
              </div>
            </div>
          {/each}
        {:else}
          <p class="m-0 px-4 py-8 text-center text-(--muted) text-[0.78rem] leading-[1.6]" data-testid="queue-empty">
            播放队列为空。从音乐库或专辑开始播放后，这里会显示播放顺序。
          </p>
        {/if}
      </div>
    </Popover.Content>
  </Popover.Portal>
</Popover.Root>
