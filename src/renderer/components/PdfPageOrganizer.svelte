<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { PDF_EDIT_WARNING, type PdfOrganizerPage } from '../lib/pdf-pages'

  interface Props {
    pages: PdfOrganizerPage[]
    selectedIds: Set<string>
    busy?: boolean
    adding?: boolean
    error?: string | null
    onclose: () => void
    onadd: () => void
    ontoggle: (id: string) => void
    onselectall: () => void
    onclear: () => void
    onmove: (id: string, direction: -1 | 1) => void
    onreorder: (sourceId: string, targetId: string) => void
    onsave: () => void
  }

  let {
    pages,
    selectedIds,
    busy = false,
    adding = false,
    error = null,
    onclose,
    onadd,
    ontoggle,
    onselectall,
    onclear,
    onmove,
    onreorder,
    onsave
  }: Props = $props()

  let dialogElement: HTMLDivElement | null = $state(null)
  let previouslyFocused: HTMLElement | null = null
  let draggedId: string | null = $state(null)
  const selectedCount = $derived(pages.filter((page) => selectedIds.has(page.id)).length)

  function focusableElements(): HTMLElement[] {
    if (!dialogElement) return []
    return Array.from(
      dialogElement.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])'
      )
    )
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !busy && !adding) {
      event.preventDefault()
      onclose()
      return
    }
    if (event.key !== 'Tab') return

    const focusable = focusableElements()
    if (focusable.length === 0) {
      event.preventDefault()
      dialogElement?.focus()
      return
    }

    const first = focusable[0]
    const last = focusable.at(-1)!
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  function handleBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget && !busy && !adding) onclose()
  }

  function handleDragStart(event: DragEvent, id: string): void {
    if (busy || adding) {
      event.preventDefault()
      return
    }
    draggedId = id
    event.dataTransfer?.setData('text/plain', id)
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  }

  function handleDrop(event: DragEvent, targetId: string): void {
    event.preventDefault()
    const sourceId = draggedId || event.dataTransfer?.getData('text/plain')
    draggedId = null
    if (sourceId && sourceId !== targetId) onreorder(sourceId, targetId)
  }

  onMount(() => {
    previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    void tick().then(() => focusableElements()[0]?.focus())
    return () => previouslyFocused?.focus()
  })
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<div class="backdrop" role="presentation" onmousedown={handleBackdrop}>
  <div
    class="organizer"
    role="dialog"
    aria-modal="true"
    aria-labelledby="pdf-organizer-title"
    bind:this={dialogElement}
    tabindex="-1"
  >
    <header>
      <div>
        <h2 id="pdf-organizer-title">Save PDF pages</h2>
        <p>Select, add, and reorder pages, then save them to a new PDF.</p>
      </div>
      <button
        class="icon-button"
        type="button"
        onclick={onclose}
        disabled={busy || adding}
        aria-label="Close PDF organizer"
      >
        <span class="material-symbols-outlined">close</span>
      </button>
    </header>

    <div class="warning" role="note">
      <span class="material-symbols-outlined">warning</span>
      <span>{PDF_EDIT_WARNING}</span>
    </div>

    <div class="actions">
      <button
        class="secondary-button"
        type="button"
        onclick={onadd}
        disabled={busy || adding}
        aria-label="Add PDFs to merge"
      >
        <span class:spinning={adding} class="material-symbols-outlined">
          {adding ? 'progress_activity' : 'add'}
        </span>
        {adding ? 'Reading PDFs…' : 'Add PDFs to Merge…'}
      </button>
      <button
        class="text-button"
        type="button"
        onclick={onselectall}
        disabled={busy || adding || selectedCount === pages.length}>Select all</button
      >
      <button
        class="text-button"
        type="button"
        onclick={onclear}
        disabled={busy || adding || selectedCount === 0}>Clear</button
      >
      <span class="selection-count" aria-live="polite">
        {selectedCount} of {pages.length} selected
      </span>
    </div>

    <div class="page-grid" aria-label="PDF pages">
      {#each pages as page, index (page.id)}
        <article
          class:selected={selectedIds.has(page.id)}
          class:dragging={draggedId === page.id}
          class="page-card"
          draggable={!busy && !adding}
          ondragstart={(event) => handleDragStart(event, page.id)}
          ondragend={() => (draggedId = null)}
          ondragover={(event) => event.preventDefault()}
          ondrop={(event) => handleDrop(event, page.id)}
        >
          <button
            class="page-toggle"
            type="button"
            aria-pressed={selectedIds.has(page.id)}
            aria-label={`${selectedIds.has(page.id) ? 'Exclude' : 'Include'} ${page.sourceName} page ${page.pageIndex + 1}`}
            onclick={() => ontoggle(page.id)}
            disabled={busy || adding}
          >
            {#if page.thumbnailUrl}
              <img src={page.thumbnailUrl} alt="" />
            {:else}
              <span class="page-placeholder material-symbols-outlined">description</span>
            {/if}
            <span class="check material-symbols-outlined">
              {selectedIds.has(page.id) ? 'check_circle' : 'circle'}
            </span>
          </button>
          <div class="page-label">
            <span title={page.sourceName}>{page.sourceName}</span>
            <strong>Page {page.pageIndex + 1}</strong>
          </div>
          <div class="order-actions">
            <button
              type="button"
              onclick={() => onmove(page.id, -1)}
              disabled={busy || adding || index === 0}
              aria-label={`Move ${page.sourceName} page ${page.pageIndex + 1} earlier`}
            >
              <span class="material-symbols-outlined">arrow_back</span>
            </button>
            <button
              type="button"
              onclick={() => onmove(page.id, 1)}
              disabled={busy || adding || index === pages.length - 1}
              aria-label={`Move ${page.sourceName} page ${page.pageIndex + 1} later`}
            >
              <span class="material-symbols-outlined">arrow_forward</span>
            </button>
          </div>
        </article>
      {/each}
    </div>

    {#if error}
      <div class="error" role="alert">
        <span class="material-symbols-outlined">error</span>
        <span>{error}</span>
      </div>
    {/if}

    <footer>
      <button class="secondary-button" type="button" onclick={onclose} disabled={busy || adding}
        >Cancel</button
      >
      <button
        class="primary-button"
        type="button"
        onclick={onsave}
        disabled={busy || adding || selectedCount === 0}
      >
        {#if busy}<span class="material-symbols-outlined spinning">progress_activity</span>{/if}
        {busy
          ? 'Creating PDF…'
          : `Save ${selectedCount} ${selectedCount === 1 ? 'Page' : 'Pages'} To…`}
      </button>
    </footer>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgba(0, 0, 0, 0.68);
  }

  .organizer {
    display: flex;
    flex-direction: column;
    width: min(920px, 100%);
    max-height: min(760px, 92vh);
    overflow: hidden;
    background: var(--color-surface, #161617);
    border: 1px solid var(--color-border, #27272a);
    border-radius: 10px;
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.55);
    color: var(--color-text-main, #e4e4e7);
  }

  header,
  footer,
  .actions {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  header {
    justify-content: space-between;
    padding: 18px 20px 14px;
    border-bottom: 1px solid var(--color-border, #27272a);
  }

  h2,
  p {
    margin: 0;
  }

  h2 {
    font-size: 17px;
    font-weight: 600;
  }

  p {
    margin-top: 4px;
    color: var(--color-text-dim, #71717a);
    font-size: 13px;
  }

  .icon-button,
  .order-actions button {
    display: grid;
    place-items: center;
    padding: 5px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--color-text-dim, #71717a);
    cursor: pointer;
  }

  .icon-button:hover:not(:disabled),
  .order-actions button:hover:not(:disabled) {
    border-color: var(--color-border, #27272a);
    color: var(--color-text-main, #e4e4e7);
  }

  .warning,
  .error {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    margin: 14px 20px 0;
    padding: 10px 12px;
    border-radius: 6px;
    font-size: 12px;
    line-height: 1.45;
  }

  .warning {
    border: 1px solid color-mix(in srgb, #f59e0b, transparent 62%);
    background: color-mix(in srgb, #f59e0b, transparent 90%);
    color: #fbbf24;
  }

  .warning .material-symbols-outlined,
  .error .material-symbols-outlined {
    flex: 0 0 auto;
    font-size: 18px;
  }

  .actions {
    padding: 14px 20px 10px;
  }

  .secondary-button,
  .primary-button,
  .text-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    border-radius: 5px;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }

  .secondary-button {
    padding: 7px 11px;
    border: 1px solid var(--color-border, #27272a);
    background: transparent;
    color: var(--color-text-main, #e4e4e7);
  }

  .primary-button {
    padding: 8px 13px;
    border: 1px solid var(--color-primary, #00e5ff);
    background: var(--color-primary, #00e5ff);
    color: #071013;
    font-weight: 600;
  }

  .text-button {
    padding: 5px 4px;
    border: 0;
    background: transparent;
    color: var(--color-primary, #00e5ff);
  }

  button:disabled {
    cursor: default;
    opacity: 0.42;
  }

  .secondary-button .material-symbols-outlined,
  .primary-button .material-symbols-outlined {
    font-size: 17px;
  }

  .selection-count {
    margin-left: auto;
    color: var(--color-text-dim, #71717a);
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: 11px;
  }

  .page-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(138px, 1fr));
    gap: 12px;
    min-height: 160px;
    padding: 10px 20px 20px;
    overflow: auto;
  }

  .page-card {
    min-width: 0;
    padding: 7px;
    border: 1px solid var(--color-border, #27272a);
    border-radius: 7px;
    background: var(--color-surface-dark, #0a0a0a);
  }

  .page-card.selected {
    border-color: color-mix(in srgb, var(--color-primary, #00e5ff), transparent 35%);
  }

  .page-card.dragging {
    opacity: 0.45;
  }

  .page-toggle {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 0.74;
    overflow: hidden;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: #f4f4f4;
    color: #52525b;
    cursor: pointer;
  }

  .page-toggle img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .page-placeholder {
    font-size: 38px;
  }

  .check {
    position: absolute;
    top: 5px;
    right: 5px;
    border-radius: 50%;
    background: var(--color-surface-dark, #0a0a0a);
    color: var(--color-primary, #00e5ff);
    font-size: 21px;
  }

  .page-label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding: 7px 1px 5px;
    font-size: 11px;
  }

  .page-label span {
    overflow: hidden;
    color: var(--color-text-dim, #71717a);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .page-label strong {
    font-weight: 500;
  }

  .order-actions {
    display: flex;
    justify-content: space-between;
  }

  .order-actions .material-symbols-outlined {
    font-size: 16px;
  }

  .error {
    border: 1px solid color-mix(in srgb, var(--color-error, #ef4444), transparent 55%);
    background: color-mix(in srgb, var(--color-error, #ef4444), transparent 90%);
    color: var(--color-error, #ef4444);
  }

  footer {
    justify-content: flex-end;
    padding: 14px 20px;
    border-top: 1px solid var(--color-border, #27272a);
  }

  .spinning {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinning {
      animation: none;
    }
  }
</style>
