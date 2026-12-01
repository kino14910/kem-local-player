<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Dialog } from 'bits-ui';
  import { FileUpload } from '@skeletonlabs/skeleton-svelte';
  import Icon from './Icon.svelte';
  import { collectDroppedFolders, type DirectoryDrop } from './music-directory-drop.ts';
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
  /** Nested dragenter/dragleave pairs; only zero means the pointer left the dialog. */
  let dragDepth = $state(0);
  let readingDrop = $state(false);
  let disposed = false;
  /** Bumped on close/unmount so in-flight drops never write into a new session. */
  let session = 0;

  let dropActive = $derived(dragDepth > 0 && !pending && !readingDrop);

  // Reopening the dialog starts from a clean slate instead of a stale notice.
  $effect(() => {
    if (open) return;
    confirmingId = null;
    notice = null;
    dragDepth = 0;
    readingDrop = false;
    session += 1;
  });

  // A modal owns the window: OS file drops must never navigate the page.
  $effect(() => {
    if (!open) return;
    const prevent = (event: DragEvent) => {
      if (hasFiles(event.dataTransfer)) event.preventDefault();
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  });

  onDestroy(() => {
    disposed = true;
    session += 1;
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

  function mergeNotice(summary: Notice, issues: Notice[]): Notice {
    if (!issues.length) return summary;
    const failed = summary.tone === 'error' || issues.some((issue) => issue.tone === 'error');
    return {
      tone: failed ? 'error' : summary.tone === 'success' ? 'info' : summary.tone,
      text: [summary.text, ...issues.map((issue) => issue.text)].join(' '),
    };
  }

  function describeDropIssues(drop: DirectoryDrop): Notice[] {
    const issues: Notice[] = [];
    if (drop.rejectedFiles.length) {
      issues.push({
        tone: 'info',
        text: `只能添加文件夹，已忽略普通文件：${listNames(drop.rejectedFiles)}。`,
      });
    }
    if (drop.failures.length) {
      const shown = drop.failures
        .slice(0, 3)
        .map((failure) => `「${failure.path}」（${failure.reason}）`)
        .join('、');
      const rest = drop.failures.length > 3 ? ` 等 ${drop.failures.length} 项` : '';
      issues.push({ tone: 'error', text: `部分目录无法读取：${shown}${rest}。` });
    }
    if (drop.emptyFolders.length) {
      issues.push({
        tone: 'info',
        text: `「${drop.emptyFolders.join('」「')}」中没有找到可导入的文件。`,
      });
    }
    if (drop.unresolved) {
      issues.push({ tone: 'error', text: `${drop.unresolved} 个拖入项无法识别，已跳过。` });
    }
    return issues;
  }

  function listNames(names: string[], limit = 3): string {
    const shown = names.slice(0, limit).join('、');
    return names.length > limit ? `${shown} 等 ${names.length} 个` : shown;
  }

  function errorText(error: unknown): string {
    return error instanceof Error && error.message ? error.message : '未知错误';
  }

  function hasFiles(transfer: DataTransfer | null): boolean {
    return !!transfer && Array.from(transfer.types).includes('Files');
  }

  function handleDragEnter(event: DragEvent) {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepth += 1;
  }

  function handleDragOver(event: DragEvent) {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = pending || readingDrop ? 'none' : 'copy';
    }
  }

  function handleDragLeave() {
    if (!dragDepth) return;
    dragDepth = Math.max(0, dragDepth - 1);
  }

  async function handleDrop(event: DragEvent) {
    event.preventDefault();
    dragDepth = 0;
    const transfer = event.dataTransfer;
    if (!transfer || !hasFiles(transfer)) return;
    if (pending || readingDrop) {
      notice = { tone: 'info', text: '正在处理上一批目录，请稍候。' };
      return;
    }

    const epoch = session;
    readingDrop = true;
    notice = null;
    try {
      const drop = await collectDroppedFolders(transfer);
      if (epoch !== session) return;
      readingDrop = false;
      const issues = describeDropIssues(drop);
      const files = drop.folders.flatMap((folder) => folder.files);
      if (!files.length) {
        notice = {
          tone: issues.some((issue) => issue.tone === 'error') ? 'error' : 'info',
          text: issues.map((issue) => issue.text).join(' ') || '没有读取到可添加的音乐目录。',
        };
        return;
      }
      await runImport(files, issues, epoch);
    } catch (error) {
      if (epoch === session) {
        notice = { tone: 'error', text: `读取拖入的文件夹失败：${errorText(error)}` };
      }
    } finally {
      if (epoch === session && !disposed) readingDrop = false;
    }
  }

  /** The picker and drops share this runner; validation lives in the library. */
  async function runImport(files: File[], issues: Notice[], epoch: number) {
    if (!files.length) return;
    pending = true;
    notice = null;
    try {
      const results = await onAddDirectory(files);
      if (epoch === session) notice = mergeNotice(summarize(results), issues);
    } catch (error) {
      if (epoch === session) {
        notice = { tone: 'error', text: `添加目录失败：${errorText(error)}` };
      }
    } finally {
      if (!disposed) pending = false;
    }
  }

  async function acceptFolder({ files }: { files: File[] }) {
    if (!files.length || pending || readingDrop) return;
    await runImport(files, [], session);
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
      ondragenter={handleDragEnter}
      ondragover={handleDragOver}
      ondragleave={handleDragLeave}
      ondrop={handleDrop}
      onOpenAutoFocus={(event) => {
        if (!contentEl) return;
        event.preventDefault();
        contentEl.focus();
      }}
    >
      {#if dropActive || readingDrop}
        <div
          class="md-drop pointer-events-none absolute inset-2 z-20 grid place-items-center px-6 text-center"
          data-testid="music-directory-drop-zone"
          data-phase={readingDrop ? 'reading' : 'dragging'}
          role="status"
          aria-live="polite"
        >
          <div class="flex flex-col items-center gap-2">
            <span class="md-tile grid size-12 place-items-center rounded-full" aria-hidden="true">
              <Icon name="folder" size={24} />
            </span>
            <p class="m-0 text-[0.95rem] font-semibold">
              {readingDrop ? '正在读取文件夹…' : '松开鼠标即可添加文件夹'}
            </p>
            <p class="md-muted m-0 max-w-[22rem] text-[0.78rem] leading-[1.6]">
              {readingDrop
                ? '正在枚举目录中的文件，请稍候。'
                : '支持一次拖入多个文件夹，普通文件会被忽略。'}
            </p>
            {#if readingDrop}
              <span class="md-spinner" aria-hidden="true"></span>
            {/if}
          </div>
        </div>
      {/if}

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
            disabled={pending || readingDrop}
          >
            <Icon name="plus" size={16} />
            {readingDrop ? '读取中…' : pending ? '导入中…' : '添加音乐目录'}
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
                点击上方「添加音乐目录」选择包含 MP3、FLAC、OGG、Opus、WAV、M4A 的文件夹，也可以直接把文件夹拖进此窗口。曲库会读取音频标签与 ID3 SYLT 同步歌词。
              </p>
            </div>
          </div>
        {/if}
      </div>

      <footer class="md-border flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
        <p class="md-muted m-0 text-[0.72rem] leading-[1.5]">
          {importing ? '正在读取目录，可继续操作。' : '拖入文件夹即可添加；移除目录不会删除或移动磁盘文件。'}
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

  :global(.md-drop) {
    border: 2px dashed var(--color-primary-500);
    border-radius: 1rem;
    background: color-mix(in srgb, var(--color-primary-500) 14%, transparent);
    color: light-dark(var(--color-primary-800), var(--color-primary-100));
  }

  :global(.md-spinner) {
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 9999px;
    border: 2px solid color-mix(in srgb, var(--color-primary-500) 28%, transparent);
    border-top-color: var(--color-primary-500);
    animation: md-spin 700ms linear infinite;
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

  @keyframes md-spin {
    to {
      transform: rotate(360deg);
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

    :global(.md-spinner) {
      animation: none;
    }
  }
</style>
