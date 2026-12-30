<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import type { Editor } from '@tiptap/core'
  import {
    clearDocumentSearch,
    getDocumentSearchSnapshot,
    moveToDocumentSearchMatch,
    replaceAllDocumentSearchMatches,
    replaceCurrentDocumentSearchMatch,
    setDocumentSearchQuery,
    type DocumentSearchSnapshot
  } from '../../lib/tiptap/document-search-extension'
  import { isExactPlatformShortcut } from '../../lib/shortcuts'

  interface Props {
    editor: Editor
    initialQuery?: string
    readOnly?: boolean
    onquerychange?: (query: string) => void
    onclose: () => void
  }

  let { editor, initialQuery = '', readOnly = false, onquerychange, onclose }: Props = $props()

  let query = $state('')
  let replacement = $state('')
  let replaceOpen = $state(false)
  let replaceAllLimited = $state(false)
  let initialized = $state(false)
  let findInput: HTMLInputElement | undefined = $state(undefined)
  let replaceInput: HTMLInputElement | undefined = $state(undefined)
  let snapshot: DocumentSearchSnapshot = $state.raw({
    query: '',
    matches: [],
    activeIndex: -1
  })

  const hasMatches = $derived(snapshot.matches.length > 0)
  const resultLabel = $derived.by(() => {
    if (query.length === 0) return 'Type to find'
    if (!hasMatches) return 'No results'
    return `${snapshot.activeIndex + 1} of ${snapshot.matches.length}`
  })

  $effect(() => {
    const currentEditor = editor
    const syncSnapshot = (): void => {
      snapshot = getDocumentSearchSnapshot(currentEditor)
    }
    currentEditor.on('transaction', syncSnapshot)
    snapshot = getDocumentSearchSnapshot(currentEditor)

    return () => {
      currentEditor.off('transaction', syncSnapshot)
      clearDocumentSearch(currentEditor)
    }
  })

  $effect(() => {
    if (!initialized) return
    replaceAllLimited = false
    const currentEditor = editor
    const currentQuery = query
    untrack(() => {
      snapshot = setDocumentSearchQuery(
        currentEditor,
        currentQuery,
        currentEditor.state.selection.from
      )
      onquerychange?.(currentQuery)
    })
  })

  onMount(async () => {
    query = initialQuery
    initialized = true
    await tick()
    findInput?.focus()
    findInput?.select()
  })

  function focusFindInput(): void {
    void tick().then(() => findInput?.focus())
  }

  function move(direction: 1 | -1): void {
    snapshot = moveToDocumentSearchMatch(editor, direction)
    focusFindInput()
  }

  function replaceCurrent(): void {
    if (readOnly) return
    replaceAllLimited = false
    replaceCurrentDocumentSearchMatch(editor, replacement)
    snapshot = getDocumentSearchSnapshot(editor)
    void tick().then(() => replaceInput?.focus())
  }

  function replaceAll(): void {
    if (readOnly) return
    const result = replaceAllDocumentSearchMatches(editor, replacement)
    replaceAllLimited = result.limited
    snapshot = getDocumentSearchSnapshot(editor)
    void tick().then(() => replaceInput?.focus())
  }

  function toggleReplace(): void {
    replaceOpen = !replaceOpen
    if (replaceOpen) void tick().then(() => replaceInput?.focus())
  }

  function close(): void {
    clearDocumentSearch(editor)
    onclose()
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (isExactPlatformShortcut(event, 'f')) {
      event.preventDefault()
      event.stopImmediatePropagation()
      findInput?.focus()
      findInput?.select()
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      close()
      return
    }

    if (event.key === 'Enter' && event.target === findInput) {
      event.preventDefault()
      event.stopImmediatePropagation()
      move(event.shiftKey ? -1 : 1)
      return
    }

    if (event.key === 'Enter' && event.target === replaceInput) {
      event.preventDefault()
      event.stopImmediatePropagation()
      replaceCurrent()
      return
    }

    // Saving is universal even while a form field has focus.
    if (isExactPlatformShortcut(event, 's')) return

    // Keep editor/global shortcuts from consuming Tab, arrows, and typing
    // while focus is inside this non-modal toolbar.
    event.stopImmediatePropagation()
  }
</script>

<div class="find-bar-shell">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section class="find-bar" role="search" aria-label="Find in document" onkeydown={handleKeydown}>
    <div class="find-row">
      {#if !readOnly}
        <button
          class="icon-button replace-toggle"
          type="button"
          aria-label={replaceOpen ? 'Hide replace' : 'Show replace'}
          aria-expanded={replaceOpen}
          onclick={toggleReplace}
        >
          <span class="material-symbols-outlined" aria-hidden="true">
            {replaceOpen ? 'expand_more' : 'chevron_right'}
          </span>
        </button>
      {/if}
      <div class="input-wrap">
        <span class="material-symbols-outlined search-icon" aria-hidden="true">search</span>
        <input
          bind:this={findInput}
          bind:value={query}
          class="find-input"
          type="text"
          placeholder="Find"
          aria-label="Find in document"
          autocomplete="off"
          spellcheck="false"
        />
      </div>
      <span class="result-count" aria-live="polite">{resultLabel}</span>
      <button
        class="icon-button"
        type="button"
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        disabled={!hasMatches}
        onclick={() => move(-1)}
      >
        <span class="material-symbols-outlined" aria-hidden="true">keyboard_arrow_up</span>
      </button>
      <button
        class="icon-button"
        type="button"
        aria-label="Next match"
        title="Next match (Enter)"
        disabled={!hasMatches}
        onclick={() => move(1)}
      >
        <span class="material-symbols-outlined" aria-hidden="true">keyboard_arrow_down</span>
      </button>
      <button
        class="icon-button"
        type="button"
        aria-label="Close find"
        title="Close (Escape)"
        onclick={close}
      >
        <span class="material-symbols-outlined" aria-hidden="true">close</span>
      </button>
    </div>

    {#if replaceOpen && !readOnly}
      <div class="replace-row">
        <div class="replace-spacer" aria-hidden="true"></div>
        <div class="input-wrap">
          <span class="material-symbols-outlined search-icon" aria-hidden="true">find_replace</span>
          <input
            bind:this={replaceInput}
            bind:value={replacement}
            class="find-input"
            type="text"
            placeholder="Replace with"
            aria-label="Replace with"
            autocomplete="off"
            spellcheck="false"
          />
        </div>
        <button class="text-button" type="button" disabled={!hasMatches} onclick={replaceCurrent}
          >Replace</button
        >
        <button class="text-button" type="button" disabled={!hasMatches} onclick={replaceAll}
          >Replace All</button
        >
      </div>
      {#if replaceAllLimited}
        <p class="replace-message" aria-live="polite">
          Too many matches. Narrow the search before Replace All.
        </p>
      {/if}
    {/if}
  </section>
</div>

<style>
  .find-bar-shell {
    z-index: var(--z-dropdown, 100);
    display: flex;
    flex: 0 0 auto;
    justify-content: flex-end;
    padding: 8px 12px 0;
    background: var(--color-canvas, #0a0a0a);
  }

  .find-bar {
    width: min(680px, 100%);
    padding: 6px;
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-md, 6px);
    background: var(--color-surface, #161617);
    box-shadow: 0 6px 18px var(--overlay-scrim, rgba(0, 0, 0, 0.35));
  }

  .find-row,
  .replace-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .replace-row {
    margin-top: 6px;
  }

  .replace-message {
    margin: 6px 4px 0 32px;
    color: var(--color-warning, #f59e0b);
    font-size: 11px;
  }

  .replace-spacer,
  .replace-toggle {
    flex: 0 0 28px;
  }

  .input-wrap {
    display: flex;
    flex: 1 1 180px;
    min-width: 120px;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 8px;
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-sm, 4px);
    background: var(--color-surface-dark, #0a0a0a);
  }

  .input-wrap:focus-within {
    border-color: var(--color-primary, #00e5ff);
  }

  .search-icon {
    flex: 0 0 auto;
    color: var(--color-text-dim, #71717a);
    font-size: 16px;
  }

  .find-input {
    width: 100%;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--color-text, #e4e4e7);
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: 12px;
  }

  .find-input::placeholder {
    color: var(--color-text-dim, #71717a);
  }

  .result-count {
    min-width: 58px;
    color: var(--color-text-dim, #71717a);
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: 10px;
    text-align: center;
    white-space: nowrap;
  }

  .icon-button,
  .text-button {
    height: 28px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm, 4px);
    background: transparent;
    color: var(--color-text-muted, #a1a1aa);
    cursor: pointer;
  }

  .icon-button {
    display: inline-flex;
    width: 28px;
    align-items: center;
    justify-content: center;
    padding: 0;
  }

  .icon-button .material-symbols-outlined {
    font-size: 18px;
  }

  .text-button {
    flex: 0 0 auto;
    padding: 0 9px;
    border-color: var(--color-border, #27272a);
    background: var(--color-surface-dark, #0a0a0a);
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: 10px;
  }

  .icon-button:hover:not(:disabled),
  .text-button:hover:not(:disabled) {
    border-color: var(--color-border-hover, #3f3f46);
    color: var(--color-text-white, #ffffff);
    background: var(--overlay-hover, rgba(255, 255, 255, 0.05));
  }

  .icon-button:disabled,
  .text-button:disabled {
    cursor: default;
    opacity: 0.35;
  }

  @media (max-width: 640px) {
    .find-row,
    .replace-row {
      flex-wrap: wrap;
    }

    .input-wrap {
      flex-basis: calc(100% - 32px);
    }

    .result-count {
      margin-left: 32px;
    }
  }
</style>
