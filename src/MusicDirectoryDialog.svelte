<script lang="ts">
  import { Dialog } from 'bits-ui';
  import { FileUpload } from '@skeletonlabs/skeleton-svelte';
  import Icon from './Icon.svelte';
  import type { DirectoryImportResult, MusicDirectory } from './player-store.ts';

  let {
    open = $bindable(false),
    directories,
    onOpenChange,
    onAddDirectory,
    onRemoveDirectory,
  }: {
    /** Controlled through `bind:open`; Dialog.Root owns the open/close transitions. */
    open?: boolean;
    directories: MusicDirectory[];
    onOpenChange?: (open: boolean) => void;
    onAddDirectory: (files: File[]) => Promise<DirectoryImportResult[]>;
    onRemoveDirectory: (id: string) => void | Promise<void>;
  } = $props();

  type Notice = { tone: 'success' | 'info' | 'error'; text: string };

  let pending = $state(false);
  let removingId = $state<string | null>(null);
  let confirmingId = $state<string | null>(null);
  let notice = $state<Notice | null>(null);
  let contentEl = $state<HTMLDivElement | null>(null);

  // Reopening the dialog starts from a clean slate instead of a stale notice.
  $effect(() => {
    if (open) return;
    confirmingId = null;
    notice = null;
  });

  let importing = $derived(directories.some((directory) => directory.status === 'importing'));
  let trackTotal = $derived(
    directories.reduce((total, directory) => total + directory.trackCount, 0),
  );

  function statusLabel(directory: MusicDirectory) {
    if (directory.status === 'importing') {
      const progress = directory.progress;
      return progress?.total ? `导入中 ${progress.processed}/${progress.total}` : '扫描中';
    }
    if (directory.status === 'ready') return '已就绪';
    if (directory.status === 'empty') return '空目录';
    return '导入失败';
  }

  function progressPercent(directory: MusicDirectory) {
    const total = directory.progress?.total ?? 0;
    if (!total) return 0;
    return Math.min(100, Math.round(((directory.progress?.processed ?? 0) / total) * 100));
  }

  function summarize(results: DirectoryImportResult[]): Notice {
    if (!results.length) return { tone: 'info', text: '没有读取到可添加的音乐目录。' };
    const failed = results.some((result) => result.status === 'error');
    const changed = results.some(
      (result) => result.status === 'added' || result.status === 'refreshed',
    );
    return {
      tone: failed ? 'error' : changed ? 'success' : 'info',
      text: results.map((result) => result.message).join(' '),
    };
  }

  async function acceptFolder({ files }: { files: File[] }) {
    if (!files.length || pending) return;
    pending = true;
    notice = null;
    try {
      notice = summarize(await onAddDirectory(files));
    } catch (error) {
      notice = {
        tone: 'error',
        text: `添加目录失败：${error instanceof Error && error.message ? error.message : '未知错误'}`,
      };
    } finally {
      pending = false;
    }
  }

  async function remove(directory: MusicDirectory) {
    if (removingId) return;
    removingId = directory.id;
    try {
      await onRemoveDirectory(directory.id);
      confirmingId = null;
      notice = { tone: 'info', text: `已从曲库移除「${directory.name}」，磁盘上的文件没有改动。` };
      contentEl?.focus();
    } catch (error) {
      notice = {
        tone: 'error',
        text: `移除失败：${error instanceof Error && error.message ? error.message : '未知错误'}`,
      };
    } finally {
      removingId = null;
    }
  }
</script>

<Dialog.Root bind:open {onOpenChange}>
  <Dialog.Portal>
    <Dialog.Overlay class="md-overlay fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px]" />
    <Dialog.Content
      bind:ref={contentEl}
      class="md-panel fixed inset-0 z-50 m-auto flex h-fit max-h-[min(38rem,calc(100vh-2rem))] w-[min(40rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border outline-none"
      tabindex={-1}
      onOpenAutoFocus={(event) => {
        if (!contentEl) return;
        event.preventDefault();
        contentEl.focus();
      }}
    >
      <header class="md-border flex items-start justify-between gap-4 border-b px-5 py-4">
        <div class="min-w-0">
          <Dialog.Title class="m-0 text-[1.05rem] font-bold">管理音乐目录</Dialog.Title>
          <Dialog.Description class="md-muted mt-1 text-[0.8rem] leading-[1.55]">
            音乐目录决定曲库会收录哪些音频。移除目录只更新曲库，不会删除磁盘上的原始文件。
          </Dialog.Description>
        </div>
        <Dialog.Close class="md-icon-btn" aria-label="关闭">
          <Icon name="close" size={18} />
        </Dialog.Close>
      </header>

      <div class="flex items-center justify-between gap-3 px-5 pt-4">
        <FileUpload
          directory
          maxFiles={Number.MAX_SAFE_INTEGER}
          allowDrop={false}
          acceptedFiles={[]}
          onFileAccept={acceptFolder}
        >
          <FileUpload.Trigger
            class="md-primary inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[0.78rem] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60"
            disabled={pending}
          >
            <Icon name="plus" size={16} />
            {pending ? '导入中…' : '添加音乐目录'}
          </FileUpload.Trigger>
          <FileUpload.HiddenInput />
        </FileUpload>
        <span class="md-muted text-[0.76rem] tabular-nums">
          {directories.length} 个目录 · {trackTotal} 首
        </span>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {#if notice}
          <p
            class="md-notice m-0 mb-3 rounded-lg border px-3 py-2 text-[0.78rem] leading-[1.5]"
            data-tone={notice.tone}
            role="status"
            aria-live="polite"
          >
            {notice.text}
          </p>
        {/if}

        {#if directories.length}
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            {#each directories as directory (directory.id)}
              <li class="md-row rounded-xl border px-3 py-2.5">
                {#if confirmingId === directory.id}
                  <div class="flex flex-col gap-2.5">
                    <p class="m-0 text-[0.8rem] leading-[1.55]">
                      从曲库移除「{directory.name}」？磁盘上的文件不会被删除。
                    </p>
                    <div class="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        class="md-ghost inline-flex shrink-0 items-center justify-center rounded-lg border px-2.5 py-1 text-[0.74rem] font-medium transition-colors"
                        onclick={() => (confirmingId = null)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        class="md-danger inline-flex shrink-0 items-center justify-center rounded-lg px-2.5 py-1 text-[0.74rem] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={removingId === directory.id}
                        onclick={() => void remove(directory)}
                      >
                        {removingId === directory.id ? '移除中…' : '移除'}
                      </button>
                    </div>
                  </div>
                {:else}
                  <div class="flex items-center gap-3">
                    <span class="md-tile grid size-9 shrink-0 place-items-center rounded-lg" aria-hidden="true">
                      <Icon name="folder" size={18} />
                    </span>
                    <div class="min-w-0 flex-1">
                      <p class="m-0 truncate text-[0.86rem] font-semibold" title={directory.path}>
                        {directory.path}
                      </p>
                      <p class="md-muted m-0 truncate text-[0.74rem]" title={directory.name}>
                        {directory.trackCount} 首
                        <span aria-hidden="true"> · </span>
                        {statusLabel(directory)}
                      </p>
                      {#if directory.status === 'importing'}
                        <div
                          class="md-track mt-1.5 h-1 w-full overflow-hidden rounded-full"
                          role="progressbar"
                          aria-label={`${directory.name} 导入进度`}
                          aria-valuemin={0}
                          aria-valuemax={directory.progress?.total ?? 0}
                          aria-valuenow={directory.progress?.processed ?? 0}
                        >
                          <div
                            class="md-progress h-full rounded-full"
                            style:width={`${progressPercent(directory)}%`}
                          ></div>
                        </div>
                      {:else if directory.error}
                        <p class="md-error m-0 mt-1 text-[0.72rem] leading-[1.5]">
                          {directory.error}
                        </p>
                      {:else if directory.warningCount}
                        <p class="md-muted m-0 mt-1 text-[0.72rem] leading-[1.5]">
                          {directory.warningCount} 个文件读取异常，已按文件名回退。
                        </p>
                      {/if}
                    </div>
                    <button
                      type="button"
                      class="md-ghost inline-flex shrink-0 items-center justify-center rounded-lg border px-2.5 py-1 text-[0.74rem] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={directory.status === 'importing' || removingId !== null}
                      aria-label={`从曲库移除 ${directory.name}`}
                      onclick={() => {
                        confirmingId = directory.id;
                        notice = null;
                      }}
                    >
                      移除
                    </button>
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {:else}
          <div
            class="md-border grid place-items-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center"
            data-testid="music-directory-empty"
          >
            <span class="md-tile grid size-12 place-items-center rounded-full" aria-hidden="true">
              <Icon name="folder" size={24} />
            </span>
            <div>
              <p class="m-0 text-[0.92rem] font-semibold">还没有音乐目录</p>
              <p class="md-muted mx-auto mt-1 max-w-[24rem] text-[0.78rem] leading-[1.6]">
                点击上方「添加音乐目录」，选择包含 MP3、FLAC、OGG、Opus、WAV、M4A 的文件夹。曲库会读取音频标签与 ID3 SYLT 同步歌词。
              </p>
            </div>
          </div>
        {/if}
      </div>

      <footer class="md-border flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
        <p class="md-muted m-0 text-[0.72rem] leading-[1.5]">
          {importing ? '正在读取目录，可继续操作。' : '移除目录不会删除或移动磁盘文件。'}
        </p>
        <Dialog.Close
          class="md-ghost inline-flex shrink-0 items-center justify-center rounded-lg border px-2.5 py-1 text-[0.74rem] font-medium transition-colors"
        >
          完成
        </Dialog.Close>
      </footer>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.md-overlay[data-state='open']) {
    animation: md-dialog-fade 160ms ease-out;
  }

  :global(.md-panel) {
    border-color: light-dark(var(--color-surface-200), var(--color-surface-800));
    background: light-dark(var(--color-surface-50), var(--color-surface-900));
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
    box-shadow: 0 28px 64px -24px rgb(0 0 0 / 0.5);
  }

  :global(.md-panel[data-state='open']) {
    animation: md-dialog-pop 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  :global(.md-border) {
    border-color: light-dark(var(--color-surface-200), var(--color-surface-800));
  }

  :global(.md-row) {
    border-color: light-dark(var(--color-surface-200), var(--color-surface-800));
    background: light-dark(var(--color-surface-100), var(--color-surface-800));
  }

  :global(.md-tile) {
    background: light-dark(var(--color-surface-200), var(--color-surface-700));
    color: light-dark(var(--color-primary-700), var(--color-primary-300));
  }

  :global(.md-muted) {
    color: var(--muted);
  }

  :global(.md-track) {
    background: light-dark(var(--color-surface-300), var(--color-surface-700));
  }

  :global(.md-progress) {
    background: var(--color-primary-500);
    transition: width 200ms ease;
  }

  :global(.md-error) {
    color: light-dark(var(--color-error-600), var(--color-error-400));
  }

  :global(.md-primary) {
    background: var(--color-primary-500);
    color: var(--color-primary-contrast-500);
  }

  :global(.md-primary:hover:not(:disabled)) {
    background: var(--color-primary-600);
  }

  :global(.md-ghost) {
    border-color: light-dark(var(--color-surface-300), var(--color-surface-700));
    background: transparent;
    color: light-dark(var(--color-surface-800), var(--color-surface-100));
  }

  :global(.md-ghost:hover:not(:disabled)) {
    background: light-dark(var(--color-surface-100), var(--color-surface-800));
    border-color: var(--color-primary-500);
  }

  :global(.md-danger) {
    background: var(--color-error-500);
    color: white;
  }

  :global(.md-danger:hover:not(:disabled)) {
    background: var(--color-error-600);
  }

  :global(.md-icon-btn) {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 0.5rem;
    color: var(--muted);
    transition: background-color 150ms ease, color 150ms ease;
  }

  :global(.md-icon-btn:hover) {
    background: light-dark(var(--color-surface-100), var(--color-surface-800));
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
  }

  :global(.md-primary:focus-visible),
  :global(.md-ghost:focus-visible),
  :global(.md-danger:focus-visible),
  :global(.md-icon-btn:focus-visible) {
    outline: 2px solid var(--color-primary-500);
    outline-offset: 2px;
  }

  :global(.md-notice[data-tone='success']) {
    border-color: color-mix(in srgb, var(--color-primary-500) 38%, transparent);
    background: color-mix(in srgb, var(--color-primary-500) 10%, transparent);
    color: light-dark(var(--color-primary-700), var(--color-primary-300));
  }

  :global(.md-notice[data-tone='info']) {
    border-color: light-dark(var(--color-surface-300), var(--color-surface-700));
    background: light-dark(var(--color-surface-100), var(--color-surface-800));
    color: var(--muted);
  }

  :global(.md-notice[data-tone='error']) {
    border-color: color-mix(in srgb, var(--color-error-500) 42%, transparent);
    background: color-mix(in srgb, var(--color-error-500) 10%, transparent);
    color: light-dark(var(--color-error-700), var(--color-error-300));
  }

  @keyframes md-dialog-fade {
    from {
      opacity: 0;
    }
  }

  @keyframes md-dialog-pop {
    from {
      opacity: 0;
      transform: scale(0.97);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.md-overlay[data-state='open']),
    :global(.md-panel[data-state='open']) {
      animation: none;
    }

    :global(.md-progress) {
      transition: none;
    }
  }
</style>
