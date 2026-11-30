<script lang="ts">
  import { untrack } from 'svelte';
  import { Checkbox, ContextMenu, Toggle } from 'bits-ui';
  import { createTable } from '@humanspeak/svelte-headless-table';
  import {
    addColumnOrder,
    addHiddenColumns,
    addResizedColumns,
    addSelectedRows,
    addSortBy,
    addVirtualScroll,
  } from '@humanspeak/svelte-headless-table/plugins';
  import Icon from './Icon.svelte';
  import PlayingIndicator from './PlayingIndicator.svelte';
  import type { Track } from './player-store.ts';
  import {
    COLUMN_META,
    DEFAULT_COLUMN_ORDER,
    MENU_COLUMN_IDS,
    columnTextValues,
    fitColumnWidth,
    formatDuration,
    moveColumnId,
    type PlaylistColumnId,
  } from './playlist-table.ts';
  import { hasSearchQuery, searchTracks } from './search-tracks.ts';

  interface Props {
    /** The full playlist, in playback order. */
    tracks: Track[];
    /** Index of the playing track inside `tracks`. */
    current: number;
    playing: boolean;
    /** Reserved search interface: filters the table without touching the playlist. */
    searchQuery?: string;
    /** Receives the index of the track inside `tracks`, not the filtered row. */
    onPlay: (index: number) => void;
    /** Receives the ids currently selected in multi-select mode. */
    onSelectionChange?: (trackIds: string[]) => void;
  }

  let { tracks, current, playing, searchQuery = '', onPlay, onSelectionChange }: Props = $props();

  const SELECT_COLUMN: PlaylistColumnId = 'select';
  const ROW_HEIGHT = 48;
  const COMPACT_QUERY = '(max-width: 640px)';

  const compactQuery = typeof window === 'undefined' ? null : window.matchMedia(COMPACT_QUERY);

  let scrollEl = $state<HTMLElement | null>(null);
  let selectionMode = $state(false);
  let menuColumnId = $state<PlaylistColumnId | null>(null);
  let dragColumnId = $state<string | null>(null);
  let dropColumnId = $state<string | null>(null);

  let visibleTracks = $derived(searchTracks(tracks, searchQuery));
  let currentTrackId = $derived(tracks[current]?.id ?? null);
  let indexById = $derived(new Map(tracks.map((track, index) => [track.id, index])));

  function resizeOptions(id: PlaylistColumnId) {
    const meta = COLUMN_META[id];
    return {
      initialWidth: meta.initialWidth,
      minWidth: meta.minWidth,
      maxWidth: meta.maxWidth,
      disable: meta.fixedWidth === true,
    };
  }

  const table = createTable(() => visibleTracks, {
    select: addSelectedRows<Track>(),
    sort: addSortBy({ disableMultiSort: true }),
    order: addColumnOrder({ initialColumnIdOrder: [...DEFAULT_COLUMN_ORDER] }),
    hide: addHiddenColumns({
      initialHiddenColumnIds: compactQuery?.matches
        ? [SELECT_COLUMN, 'cover']
        : [SELECT_COLUMN],
    }),
    virtualScroll: addVirtualScroll<Track>({
      estimatedRowHeight: ROW_HEIGHT,
      bufferSize: 8,
    }),
    resize: addResizedColumns(),
  });

  const columns = table.createColumns([
    table.display({
      id: SELECT_COLUMN,
      header: '',
      cell: () => '',
      plugins: { resize: resizeOptions(SELECT_COLUMN) },
    }),
    table.column({
      id: 'index',
      header: '#',
      accessor: (track: Track) => track.id,
      plugins: { resize: resizeOptions('index'), sort: { disable: true } },
    }),
    table.column({
      id: 'cover',
      header: '封面',
      accessor: (track: Track) => track.cover ?? '',
      plugins: { resize: resizeOptions('cover'), sort: { disable: true } },
    }),
    table.column({
      accessor: 'title',
      header: '标题',
      plugins: { resize: resizeOptions('title') },
    }),
    table.column({
      accessor: 'album',
      header: '专辑',
      plugins: { resize: resizeOptions('album') },
    }),
    table.column({
      accessor: 'artist',
      header: '歌手',
      plugins: { resize: resizeOptions('artist') },
    }),
    table.column({
      accessor: 'duration',
      header: '时长',
      plugins: { resize: resizeOptions('duration') },
    }),
  ]);

  const viewModel = table.createViewModel(columns, { rowDataId: (track) => track.id });
  const pluginStates = viewModel.pluginStates;
  const selection = pluginStates.select;
  const { columnIdOrder } = pluginStates.order;
  const { hiddenColumnIds } = pluginStates.hide;
  const { columnWidths } = pluginStates.resize;
  const {
    virtualScroll,
    topSpacerHeight,
    bottomSpacerHeight,
    measureRowAction,
    measureHeaderAction,
  } = pluginStates.virtualScroll;

  let selectedCount = $derived(Object.keys(selection.selectedDataIds.current).length);
  let visibleColumnCount = $derived(Math.max(1, viewModel.current.visibleColumns.length));
  let tableWidth = $derived.by(() => {
    let total = 0;
    for (const column of viewModel.current.visibleColumns) {
      const id = column.id as PlaylistColumnId;
      total += columnWidths.current[id] ?? COLUMN_META[id]?.initialWidth ?? 120;
    }
    return Math.round(total);
  });

  $effect(() => {
    const ids = Object.keys(selection.selectedDataIds.current);
    onSelectionChange?.(ids);
  });

  // The cover column leaves the table on narrow layouts, as the old playlist did.
  $effect(() => {
    if (!compactQuery) return;
    const apply = (compact: boolean) => {
      untrack(() => {
        const hidden = hiddenColumnIds.current;
        const next = compact
          ? hidden.includes('cover')
            ? hidden
            : [...hidden, 'cover']
          : hidden.filter((id) => id !== 'cover');
        if (next !== hidden) hiddenColumnIds.current = next;
      });
    };
    apply(compactQuery.matches);
    const listener = (event: MediaQueryListEvent) => apply(event.matches);
    compactQuery.addEventListener('change', listener);
    return () => compactQuery.removeEventListener('change', listener);
  });

  function playRow(index: number | undefined) {
    if (index === undefined || index < 0) return;
    onPlay(index);
  }

  function setSelectionMode(enabled: boolean) {
    if (enabled === selectionMode) return;
    selectionMode = enabled;
    const hidden = hiddenColumnIds.current;
    hiddenColumnIds.current = enabled
      ? hidden.filter((id) => id !== SELECT_COLUMN)
      : [...hidden, SELECT_COLUMN];
    if (!enabled) selection.selectedDataIds.clear();
    requestAnimationFrame(() => rebalanceTableWidth({ shrink: true }));
  }

  function toggleColumn(id: PlaylistColumnId, visible: boolean) {
    const meta = COLUMN_META[id];
    if (!meta?.hideable) return;
    if (!visible && viewModel.current.visibleColumns.length <= 1) return;
    hiddenColumnIds.current = visible
      ? hiddenColumnIds.current.filter((hiddenId) => hiddenId !== id)
      : [...hiddenColumnIds.current, id];
    requestAnimationFrame(() => rebalanceTableWidth({ shrink: true }));
  }

  /**
   * Column widths are the source of truth for the table width, so slack left by
   * a wider container is handed to the flexible text columns instead of
   * stretching every cell (stretching would leave gaps inside the columns).
   */
  function rebalanceTableWidth({ shrink }: { shrink: boolean }) {
    const container = scrollEl;
    if (!container) return;
    const available = container.clientWidth;
    if (available <= 0) return;
    const visible = viewModel.current.visibleColumns.map(
      (column) => column.id as PlaylistColumnId,
    );
    const widths = { ...columnWidths.current };
    const sum = () => visible.reduce((total, id) => total + (widths[id] ?? 0), 0);
    const before = sum();
    let slack = available - before;
    if (Math.abs(slack) < 2) return;
    const targets = visible.filter((id) => COLUMN_META[id]?.flexible);
    const growing = slack > 0;
    if (!growing && !shrink) return;

    for (let pass = 0; pass < 3 && Math.abs(slack) >= 2; pass += 1) {
      const adjustable = targets.filter((id) =>
        growing
          ? widths[id] < COLUMN_META[id].maxWidth - 1
          : widths[id] > COLUMN_META[id].minWidth,
      );
      if (!adjustable.length) break;
      const basis = adjustable.reduce((total, id) => total + widths[id], 0) || adjustable.length;
      let moved = 0;
      for (const id of adjustable) {
        const meta = COLUMN_META[id];
        const share = Math.floor((slack * Math.max(1, widths[id])) / basis);
        const next = growing
          ? Math.min(meta.maxWidth, widths[id] + share)
          : Math.max(meta.minWidth, widths[id] + share);
        moved += next - widths[id];
        widths[id] = next;
      }
      if (moved === 0) break;
      slack -= moved;
    }
    if (sum() !== before) columnWidths.current = widths;
  }

  $effect(() => {
    const container = scrollEl;
    if (!container) return;
    const observer = new ResizeObserver(() => rebalanceTableWidth({ shrink: true }));
    observer.observe(container);
    const frame = requestAnimationFrame(() => rebalanceTableWidth({ shrink: true }));
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });

  let measureContext: CanvasRenderingContext2D | null = null;

  function measureText(text: string, font: string) {
    if (!text) return 0;
    measureContext ??= document.createElement('canvas').getContext('2d');
    if (!measureContext) return text.length * 8;
    measureContext.font = font;
    return measureContext.measureText(text).width;
  }

  function cellFont(id: PlaylistColumnId) {
    const cell = scrollEl?.querySelector<HTMLElement>(`td[data-col-id="${id}"]`);
    if (!cell) return '600 13px system-ui, sans-serif';
    const style = getComputedStyle(cell);
    return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  }

  function autoFitColumns(ids: readonly PlaylistColumnId[]) {
    if (!ids.length) return;
    const widths = { ...columnWidths.current };
    let changed = false;
    for (const id of ids) {
      if (COLUMN_META[id]?.fixedWidth) continue;
      const font = cellFont(id);
      widths[id] = fitColumnWidth(id, columnTextValues(id, tracks), (text) =>
        measureText(text, font),
      );
      changed = true;
    }
    if (changed) columnWidths.current = widths;
  }

  function autoFitAllColumns() {
    autoFitColumns(
      viewModel.current.visibleColumns
        .map((column) => column.id as PlaylistColumnId)
        .filter((id) => !COLUMN_META[id]?.fixedWidth),
    );
  }

  function trackContextColumn(event: MouseEvent) {
    const target = event.target as HTMLElement | null;
    const cell = target?.closest<HTMLElement>('th[data-col-id]');
    menuColumnId = (cell?.dataset.colId as PlaylistColumnId | undefined) ?? null;
  }

  function startColumnDrag(event: DragEvent, id: string) {
    if (id === SELECT_COLUMN) return;
    dragColumnId = id;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', id);
    }
  }

  function overColumnDrag(event: DragEvent, id: string) {
    if (!dragColumnId || dragColumnId === id || id === SELECT_COLUMN) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    dropColumnId = id;
  }

  function dropColumn(event: DragEvent, id: string) {
    const from = dragColumnId;
    dragColumnId = null;
    dropColumnId = null;
    if (!from || from === id) return;
    event.preventDefault();
    columnIdOrder.current = moveColumnId(columnIdOrder.current, from, id);
  }

  function endColumnDrag() {
    dragColumnId = null;
    dropColumnId = null;
  }
</script>

<div class="playlist-view flex min-h-0 flex-1 flex-col gap-2" data-testid="playlist-view">
  <div class="playlist-toolbar">
    {#if hasSearchQuery(searchQuery)}
      <span class="playlist-summary" aria-live="polite">
        匹配 {visibleTracks.length} / {tracks.length} 首
      </span>
    {/if}
    <div class="toolbar-actions">
      {#if selectionMode}
        <span class="selection-summary" aria-live="polite">已选 {selectedCount} 首</span>
      {/if}
      <Toggle.Root
        class="select-toggle"
        pressed={selectionMode}
        onPressedChange={setSelectionMode}
        aria-label="多选模式"
        title="多选模式"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
          <path
            d="M19,3H5A2,2 0 0,0 3,5V19A2,2 0 0,0 5,21H19A2,2 0 0,0 21,19V5A2,2 0 0,0 19,3M19,19H5V5H19V19M17.99,9L16.58,7.58L10.5,13.67L7.42,10.59L6,12L10.5,16.5L17.99,9Z"
          />
        </svg>
        <span>多选</span>
      </Toggle.Root>
    </div>
  </div>

  <div
    class="library table-wrap playlist-scroll min-h-0 flex-1"
    data-testid="playlist-scroll"
    bind:this={scrollEl}
    use:virtualScroll
    oncontextmenucapture={trackContextColumn}
  >
    <table
      class="table playlist-table"
      data-testid="playlist-table"
      {...viewModel.current.tableAttrs}
      style:width="{tableWidth}px"
    >
      <ContextMenu.Root>
        <ContextMenu.Trigger>
          {#snippet child({ props })}
            <thead {...props} use:measureHeaderAction>
              {#each viewModel.current.headerRows as headerRow (headerRow.id)}
                <tr {...headerRow.current.attrs}>
                  {#each headerRow.cells as cell (cell.id)}
                    {@const columnId = cell.id as PlaylistColumnId}
                    {@const sortOrder = cell.current.props.sort.order}
                    <th
                      {...cell.current.attrs}
                      use:cell.current.props.resize
                      class={[
                        'playlist-th',
                        `col-${columnId}`,
                        { 'drop-target': dropColumnId === cell.id, sorted: !!sortOrder },
                      ]}
                      aria-sort={sortOrder === 'asc'
                        ? 'ascending'
                        : sortOrder === 'desc'
                          ? 'descending'
                          : undefined}
                      data-col-id={cell.id}
                      data-testid={`column-${cell.id}`}
                      draggable={columnId !== SELECT_COLUMN}
                      ondragstart={(event) => startColumnDrag(event, cell.id)}
                      ondragover={(event) => overColumnDrag(event, cell.id)}
                      ondragleave={() => (dropColumnId === cell.id ? (dropColumnId = null) : null)}
                      ondrop={(event) => dropColumn(event, cell.id)}
                      ondragend={endColumnDrag}
                    >
                      {#if columnId === SELECT_COLUMN}
                        <Checkbox.Root
                          class="row-check"
                          checked={selection.allRowsSelected.current}
                          indeterminate={selection.someRowsSelected.current &&
                            !selection.allRowsSelected.current}
                          onCheckedChange={(checked) => {
                            selection.allRowsSelected.current = checked;
                          }}
                          aria-label="全选当前列表"
                          data-testid="select-all"
                        >
                          {#snippet children({ checked, indeterminate })}
                            <span
                              class="check-box"
                              data-state={indeterminate
                                ? 'indeterminate'
                                : checked
                                  ? 'checked'
                                  : 'unchecked'}
                              aria-hidden="true"
                            >
                              {#if indeterminate}
                                <span class="check-dash"></span>
                              {:else if checked}
                                <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                                  <path d="M9,16.17L4.83,12l-1.42,1.41L9,19L21,7l-1.41,-1.41z" />
                                </svg>
                              {/if}
                            </span>
                          {/snippet}
                        </Checkbox.Root>
                      {:else}
                        {@const sortState = cell.current.props.sort}
                        <button
                          type="button"
                          class="th-sort"
                          disabled={sortState.disabled}
                          onclick={(event) => sortState.toggle(event)}
                          title={`按${COLUMN_META[columnId]?.label ?? cell.id}排序`}
                          data-testid={`sort-${columnId}`}
                        >
                          <span class="th-label">{COLUMN_META[columnId]?.label ?? cell.id}</span>
                          {#if sortOrder}
                            <span class="sort-arrow" data-order={sortOrder} aria-hidden="true">
                              {sortOrder === 'asc' ? '▲' : '▼'}
                            </span>
                          {/if}
                        </button>
                      {/if}
                      <span
                        class="col-resize"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`调整${COLUMN_META[columnId]?.label ?? cell.id}列宽`}
                        use:cell.current.props.resize.drag
                        ondblclick={(event) => {
                          event.stopPropagation();
                          autoFitColumns([columnId]);
                        }}
                      ></span>
                    </th>
                  {/each}
                </tr>
              {/each}
            </thead>
          {/snippet}
        </ContextMenu.Trigger>
        <ContextMenu.Content class="playlist-menu">
          <ContextMenu.Group>
            <ContextMenu.GroupHeading class="menu-heading">显示列</ContextMenu.GroupHeading>
            {#each MENU_COLUMN_IDS as id (id)}
              <ContextMenu.CheckboxItem
                class="menu-item"
                checked={!hiddenColumnIds.current.includes(id)}
                disabled={!COLUMN_META[id].hideable}
                closeOnSelect={false}
                onCheckedChange={(checked) => toggleColumn(id, checked)}
              >
                {#snippet children({ checked })}
                  <span class="menu-check" data-state={checked ? 'checked' : 'unchecked'}>
                    {#if checked}
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                        <path d="M9,16.17L4.83,12l-1.42,1.41L9,19L21,7l-1.41,-1.41z" />
                      </svg>
                    {/if}
                  </span>
                  <span>{COLUMN_META[id].label}</span>
                {/snippet}
              </ContextMenu.CheckboxItem>
            {/each}
          </ContextMenu.Group>
          <ContextMenu.Separator class="menu-separator" />
          <ContextMenu.Item
            class="menu-item"
            disabled={!menuColumnId || COLUMN_META[menuColumnId]?.fixedWidth}
            onSelect={() => menuColumnId && autoFitColumns([menuColumnId])}
          >
            自适应此列宽
          </ContextMenu.Item>
          <ContextMenu.Item class="menu-item" onSelect={() => autoFitAllColumns()}>
            自适应所有列宽
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Root>

      <tbody {...viewModel.current.tableBodyAttrs}>
        {#if topSpacerHeight.current > 0}
          <tr class="spacer-row" aria-hidden="true">
            <td colspan={visibleColumnCount} style:height="{topSpacerHeight.current}px"></td>
          </tr>
        {/if}

        {#each viewModel.current.pageRows as row (row.id)}
          {@const track = row.original}
          {@const rowIndex = indexById.get(track.id)}
          {@const isCurrent = track.id === currentTrackId}
          {@const virtualRow = row.current.props.virtualScroll}
          {@const rowState = selection.getRowState(row)}
          {@const selected = selectionMode && rowState.isSelected.current}
          <tr
            {...row.current.attrs}
            class={[
              'data-row',
              {
                striped: virtualRow.virtualIndex % 2 === 1,
                selected,
                current: isCurrent,
              },
            ]}
            aria-current={isCurrent ? 'true' : undefined}
            data-row-id={track.id}
            use:measureRowAction={row.id}
            ondblclick={() => playRow(rowIndex)}
          >
            {#each row.cells as cell (cell.id)}
              {@const columnId = cell.id as PlaylistColumnId}
              <td
                {...cell.current.attrs}
                class={['playlist-td', `col-${columnId}`]}
                data-col-id={cell.id}
              >
                {#if columnId === SELECT_COLUMN}
                  <Checkbox.Root
                    class="row-check"
                    checked={rowState.isSelected.current}
                    onCheckedChange={(checked) => {
                      rowState.isSelected.current = checked;
                    }}
                    onpointerdown={(event) => event.stopPropagation()}
                    onclick={(event) => event.stopPropagation()}
                    ondblclick={(event) => event.stopPropagation()}
                    aria-label={`选择 ${track.title}`}
                  >
                    {#snippet children({ checked })}
                      <span
                        class="check-box"
                        data-state={checked ? 'checked' : 'unchecked'}
                        aria-hidden="true"
                      >
                        {#if checked}
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                            <path d="M9,16.17L4.83,12l-1.42,1.41L9,19L21,7l-1.41,-1.41z" />
                          </svg>
                        {/if}
                      </span>
                    {/snippet}
                  </Checkbox.Root>
                {:else if columnId === 'index'}
                  {#if isCurrent}
                    <PlayingIndicator {playing} />
                  {:else}
                    {(rowIndex ?? 0) + 1}
                  {/if}
                {:else if columnId === 'cover'}
                  {#if track.cover}
                    <img
                      class="cover size-9 rounded-lg object-cover shadow-[inset_0_1px_rgb(255_255_255/0.18)]"
                      src={track.cover}
                      alt="{track.title} 专辑封面"
                      loading="lazy"
                      decoding="async"
                    />
                  {:else}
                    <span
                      class="cover inline-grid size-9 place-items-center rounded-lg text-white/92 shadow-[inset_0_1px_rgb(255_255_255/0.18)]"
                      data-tone={(rowIndex ?? 0) % 3}
                      aria-hidden="true"
                    >
                      <Icon name="music" size={18} />
                    </span>
                  {/if}
                {:else if columnId === 'title'}
                  <span class="cell-title" class:current={isCurrent} title={track.title}>
                    {track.title}
                  </span>
                {:else if columnId === 'album'}
                  <span class="cell-muted" title={track.album || undefined}>
                    {track.album || '—'}
                  </span>
                {:else if columnId === 'artist'}
                  <span class="cell-muted" title={track.artist}>{track.artist}</span>
                {:else if columnId === 'duration'}
                  <span class="cell-duration">{formatDuration(track.duration)}</span>
                {/if}
              </td>
            {/each}
          </tr>
        {/each}

        {#if visibleTracks.length === 0}
          <tr class="empty-row">
            <td colspan={visibleColumnCount}>
              {#if hasSearchQuery(searchQuery)}
                没有匹配「{searchQuery.trim()}」的曲目
              {:else}
                曲库中还没有可显示的曲目
              {/if}
            </td>
          </tr>
        {/if}

        {#if bottomSpacerHeight.current > 0}
          <tr class="spacer-row" aria-hidden="true">
            <td colspan={visibleColumnCount} style:height="{bottomSpacerHeight.current}px"></td>
          </tr>
        {/if}
      </tbody>
    </table>
  </div>
</div>

<style>
  .playlist-toolbar {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-height: 1.9rem;
  }

  .playlist-summary,
  .selection-summary {
    color: var(--muted);
    font-size: 0.73rem;
    font-variant-numeric: tabular-nums;
  }

  .toolbar-actions {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-left: auto;
  }

  /* Classes handed to Bits UI components live outside this component's scope. */
  .playlist-toolbar :global(.select-toggle) {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 1.9rem;
    padding: 0 0.7rem;
    border: 1px solid light-dark(var(--color-surface-200), var(--color-surface-700));
    border-radius: 9999px;
    background: transparent;
    color: var(--muted);
    font-size: 0.74rem;
    font-weight: 650;
    white-space: nowrap;
    cursor: pointer;
    transition:
      color 150ms ease,
      border-color 150ms ease,
      background-color 150ms ease;
  }

  .playlist-toolbar :global(.select-toggle:hover) {
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
    border-color: color-mix(in srgb, var(--color-primary-500) 40%, transparent);
  }

  .playlist-toolbar :global(.select-toggle[data-state='on']) {
    border-color: color-mix(in srgb, var(--color-primary-500) 58%, transparent);
    background: color-mix(in srgb, var(--color-primary-500) 14%, transparent);
    color: light-dark(var(--color-primary-600), var(--color-primary-400));
  }

  .playlist-toolbar :global(.select-toggle:focus-visible),
  .playlist-table :global(.row-check:focus-visible) {
    outline: 2px solid var(--color-primary-500);
    outline-offset: 2px;
  }

  .playlist-scroll {
    position: relative;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
  }

  .playlist-table {
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 0;
  }

  .playlist-table th {
    position: sticky;
    top: 0;
    z-index: 3;
    height: 2.5rem;
    padding: 0 0.75rem;
    border-bottom: 1px solid light-dark(var(--color-surface-200), var(--color-surface-800));
    background: light-dark(var(--color-surface-100), var(--color-surface-900));
    color: var(--muted);
    font-size: 0.71rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    text-align: left;
    white-space: nowrap;
    user-select: none;
  }

  .playlist-th.drop-target {
    box-shadow: inset 2px 0 0 var(--color-primary-500);
  }

  .th-sort {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    max-width: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    letter-spacing: inherit;
    cursor: pointer;
  }

  .th-sort:disabled {
    cursor: default;
  }

  .th-sort:not(:disabled):hover .th-label {
    color: light-dark(var(--color-surface-900), var(--color-surface-100));
  }

  .th-sort:focus-visible {
    outline: 2px solid var(--color-primary-500);
    outline-offset: 2px;
  }

  .playlist-th.sorted .th-label {
    color: light-dark(var(--color-primary-700), var(--color-primary-300));
  }

  .sort-arrow {
    flex: none;
    font-size: 0.55rem;
    line-height: 1;
    color: var(--color-primary-500);
  }

  .playlist-td {
    height: 48px;
    padding: 0 0.75rem;
    overflow: hidden;
    vertical-align: middle;
    white-space: nowrap;
  }

  .playlist-table .col-select {
    padding: 0;
  }

  .playlist-table .col-select,
  .playlist-table .col-index,
  .playlist-table .col-cover {
    text-align: center;
  }

  .col-index {
    color: var(--muted);
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
  }

  .cell-title {
    display: block;
    overflow: hidden;
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
    font-size: 0.82rem;
    font-weight: 650;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cell-title.current {
    color: light-dark(var(--color-primary-600), var(--color-primary-400));
    font-weight: 700;
  }

  .cell-muted {
    display: block;
    overflow: hidden;
    color: var(--muted);
    font-size: 0.74rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cell-duration {
    color: var(--muted);
    font-size: 0.74rem;
    font-variant-numeric: tabular-nums;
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

  .data-row {
    transition: background-color 150ms ease;
  }

  .data-row.striped {
    background-color: color-mix(in srgb, var(--color-surface-500, #64748b) 5%, transparent);
  }

  .data-row:hover {
    background-color: color-mix(in srgb, var(--color-primary-500) 8%, transparent);
  }

  .data-row.selected {
    background-color: color-mix(in srgb, var(--color-primary-500) 6%, transparent);
  }

  .data-row.current {
    background-color: color-mix(in srgb, var(--color-primary-500) 12%, transparent);
  }

  .data-row.current:hover {
    background-color: color-mix(in srgb, var(--color-primary-500) 18%, transparent);
  }

  .spacer-row td {
    padding: 0;
    border: 0;
  }

  .empty-row td {
    height: 12rem;
    color: var(--muted);
    font-size: 0.82rem;
    text-align: center;
  }

  .playlist-table :global(.row-check) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-primary-contrast-500);
    cursor: pointer;
  }

  .check-box {
    display: inline-grid;
    place-items: center;
    width: 1rem;
    height: 1rem;
    border: 1.5px solid color-mix(in srgb, var(--muted) 55%, transparent);
    border-radius: 0.3rem;
    transition:
      background-color 140ms ease,
      border-color 140ms ease;
  }

  .check-box[data-state='checked'],
  .check-box[data-state='indeterminate'] {
    border-color: var(--color-primary-500);
    background: var(--color-primary-500);
  }

  .check-dash {
    width: 0.55rem;
    height: 2px;
    border-radius: 9999px;
    background: currentColor;
  }

  .col-resize {
    position: absolute;
    top: 0;
    right: 0;
    width: 0.6rem;
    height: 100%;
    cursor: col-resize;
    touch-action: none;
  }

  .col-resize::after {
    position: absolute;
    top: 22%;
    right: 0.22rem;
    bottom: 22%;
    width: 1px;
    background: color-mix(in srgb, var(--muted) 50%, transparent);
    content: '';
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .playlist-th:hover .col-resize::after,
  .col-resize:hover::after {
    opacity: 1;
  }

  :global(.playlist-menu) {
    z-index: 60;
    min-width: 11.5rem;
    padding: 0.35rem;
    border: 1px solid light-dark(var(--color-surface-200), var(--color-surface-700));
    border-radius: 0.7rem;
    background: light-dark(var(--color-surface-50), var(--color-surface-900));
    box-shadow: 0 20px 42px -24px rgb(0 0 0 / 0.6);
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
  }

  :global(.playlist-menu .menu-heading) {
    padding: 0.3rem 0.5rem;
    color: var(--muted);
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.08em;
  }

  :global(.playlist-menu .menu-item) {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.4rem 0.5rem;
    border-radius: 0.45rem;
    font-size: 0.78rem;
    cursor: pointer;
    outline: none;
    user-select: none;
  }

  :global(.playlist-menu .menu-item[data-highlighted]),
  :global(.playlist-menu .menu-item:hover) {
    background: color-mix(in srgb, var(--color-primary-500) 13%, transparent);
  }

  :global(.playlist-menu .menu-item[data-disabled]) {
    opacity: 0.45;
    pointer-events: none;
  }

  :global(.playlist-menu .menu-check) {
    display: inline-grid;
    place-items: center;
    width: 0.95rem;
    height: 0.95rem;
    color: light-dark(var(--color-primary-600), var(--color-primary-400));
  }

  :global(.playlist-menu .menu-separator) {
    height: 1px;
    margin: 0.3rem 0.25rem;
    background: light-dark(var(--color-surface-200), var(--color-surface-700));
  }

  @media (prefers-reduced-motion: reduce) {
    .data-row,
    .select-toggle,
    .check-box,
    .col-resize::after {
      transition: none;
    }
  }
</style>
