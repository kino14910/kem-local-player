<script lang="ts">
  import Icon from '../../components/ui/Icon.svelte';

  interface Props {
    /** 当前搜索值。传入时组件为受控模式，需配合 onValueChange 使用。 */
    value?: string;
    /** 搜索值变化回调，受控与非受控模式下都会触发。 */
    onValueChange?: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    id?: string;
  }

  let {
    value,
    onValueChange,
    placeholder = '搜索歌曲、艺术家、专辑或文件名',
    disabled = false,
    id = 'playlist-search',
  }: Props = $props();

  // 受控模式以 value 为准；未传 value 时退回内部状态，保证单独使用也能输入。
  let draft = $state('');
  let inputElement = $state<HTMLInputElement | null>(null);

  const query = $derived(value ?? draft);
  const hasValue = $derived(query.length > 0);

  function commit(next: string) {
    if (next === query) return;
    draft = next;
    onValueChange?.(next);
  }

  function clearSearch() {
    commit('');
    inputElement?.focus();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !hasValue) return;
    event.preventDefault();
    event.stopPropagation();
    clearSearch();
  }
</script>

<div class="playlist-search flex min-w-0 items-center gap-2.5" role="search" data-testid="playlist-search">
  <div
    class={[
      'search-field relative flex h-9 min-w-0 flex-1 items-center',
      { 'is-disabled': disabled },
    ]}
  >
    <span class="pointer-events-none absolute left-2.5 flex items-center text-(--muted)" aria-hidden="true">
      <Icon name="search" size={16} />
    </span>
    <label class="sr-only" for={id}>搜索曲库</label>
    <input
      bind:this={inputElement}
      {id}
      type="search"
      class="search-input h-full w-full min-w-0 rounded-[inherit] pl-8 pr-9 text-[0.8rem]"
      {placeholder}
      {disabled}
      value={query}
      autocomplete="off"
      autocorrect="off"
      spellcheck="false"
      enterkeyhint="search"
      oninput={(event) => commit(event.currentTarget.value)}
      onkeydown={handleKeydown}
      data-testid="playlist-search-input"
    />
    {#if hasValue && !disabled}
      <button
        type="button"
        class="search-clear absolute right-1.5 grid size-6 place-items-center rounded-md transition-colors"
        aria-label="清空搜索"
        title="清空搜索（Esc）"
        onclick={clearSearch}
        data-testid="playlist-search-clear"
      >
        <Icon name="close" size={14} />
      </button>
    {/if}
  </div>
</div>

<style>
  .search-field {
    border: 1px solid light-dark(var(--color-surface-300), var(--color-surface-700));
    border-radius: 0.6rem;
    background: light-dark(var(--color-surface-50), var(--color-surface-900));
    transition:
      border-color 150ms ease,
      box-shadow 150ms ease;
  }

  .search-field:focus-within {
    border-color: color-mix(in srgb, var(--color-primary-500) 68%, transparent);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary-500) 18%, transparent);
  }

  .search-field.is-disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .search-field.is-disabled .search-input {
    cursor: not-allowed;
  }

  .search-input {
    border: 0;
    background: transparent;
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
    font-family: inherit;
    outline: none;
    appearance: none;
  }

  .search-input::placeholder {
    color: var(--muted);
  }

  .search-input::-webkit-search-cancel-button,
  .search-input::-webkit-search-decoration {
    display: none;
    appearance: none;
  }

  .search-clear {
    border: 0;
    background: transparent;
    color: var(--muted);
    cursor: pointer;
  }

  .search-clear:hover {
    background: color-mix(in srgb, var(--color-surface-500, #64748b) 18%, transparent);
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
  }

  .search-clear:focus-visible {
    outline: 2px solid var(--color-primary-500);
    outline-offset: 1px;
  }

  @media (prefers-reduced-motion: reduce) {
    .search-field,
    .search-clear {
      transition: none;
    }
  }
</style>
