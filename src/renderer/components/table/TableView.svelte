<script lang="ts">
  import { untrack } from 'svelte'
  import { activeCollection } from '../../stores/collections'
  import { workspace, type TableTab } from '../../stores/workspace.svelte'
  import { openResolvedPath } from '../../lib/link-navigation'
  import { tableStore, type TableRowGroup } from '../../stores/table.svelte'
  import { tableHistory } from '../../stores/table-history.svelte'
  import { tableViewsStore, TITLE_COLUMN } from '../../stores/table-views.svelte'
  import { calculateVirtualListState, type VirtualListState } from '../../lib/virtual-list'
  import type { CollectionRow } from '../../types/cli'
  import type { CollectionColumn } from '../../types/cli'
  import TableToolbar from './TableToolbar.svelte'
  import TableHeader from './TableHeader.svelte'
  import TableRow from './TableRow.svelte'
  import TableGroupHeader from './TableGroupHeader.svelte'
  import TableAddRow from './TableAddRow.svelte'
  import SaveViewModal from './SaveViewModal.svelte'
  import AddColumnModal from './AddColumnModal.svelte'
  import FormulaModal from './FormulaModal.svelte'
  import LookupRollupModal from './LookupRollupModal.svelte'
  import { cliFeatures } from '../../lib/cli-features.svelte'

  interface Props {
    tabId: string
  }
  let { tabId }: Props = $props()

  const ROW_HEIGHT = 36
  const BUFFER = 12
  const TITLE_WIDTH = 240

  let scrollTop = $state(0)
  /** True once the table is scrolled horizontally — drives the sticky Title column shadow. */
  let scrolledX = $state(false)
  let viewportHeight = $state(480)
  let scrollEl: HTMLDivElement | null = $state(null)
  let saveModalOpen = $state(false)
  let addColumnModalOpen = $state(false)
  let formulaModal = $state<{
    field: CollectionColumn | null
    initialName?: string
  } | null>(null)
  let lookupRollupModal = $state<{
    kind: 'lookup' | 'rollup'
    field: CollectionColumn | null
    initialName?: string
  } | null>(null)
  /** Index of the selected visual row (for keyboard nav + Title open). */
  let selectedIndex = $state(-1)

  const tab = $derived(
    (() => {
      const t = workspace.tabs[tabId]
      return t && t.kind === 'table' ? (t as TableTab) : null
    })()
  )

  const status = $derived(tableStore.state(tabId))
  const columns = $derived(tableStore.visibleColumns(tabId))
  const formulaScope = $derived.by<string | null>(() => {
    const folder = (tab?.folderPath ?? '').replace(/^\.\/+/, '').replace(/^\/+|\/+$/g, '')
    return folder && folder !== '.' ? folder : null
  })

  /** Flattened render list: group headers interleaved with rows (or just rows).
   *  `key` is a stable row/group identity so edit state and DOM follow their
   *  row when a reload reorders the data (list-valued group-by can repeat a
   *  row across groups, hence the group prefix). */
  type VisualRow =
    | { type: 'group'; group: TableRowGroup; key: string }
    | { type: 'row'; row: CollectionRow; key: string }

  const visualRows = $derived.by<VisualRow[]>(() => {
    const groups = tableStore.groups(tabId)
    if (!groups) {
      return tableStore
        .filteredRows(tabId)
        .map((row) => ({ type: 'row' as const, row, key: row.path }))
    }
    const collapsed = new Set(tableStore.mergedConfig(tabId).collapsedGroups)
    const out: VisualRow[] = []
    for (const g of groups) {
      out.push({ type: 'group', group: g, key: `g\n${g.value}` })
      if (!collapsed.has(g.value)) {
        for (const row of g.rows) out.push({ type: 'row', row, key: `${g.value}\n${row.path}` })
      }
    }
    return out
  })

  const totalWidth = $derived(
    TITLE_WIDTH + columns.reduce((sum, c) => sum + tableStore.columnWidth(tabId, c.name), 0)
  )

  const virtualState = $derived.by<VirtualListState>(() =>
    calculateVirtualListState(scrollTop, viewportHeight, {
      itemHeight: ROW_HEIGHT,
      totalItems: visualRows.length,
      buffer: BUFFER
    })
  )

  // rAF-throttled scroll tracking for both axes (vertical drives virtualization,
  // horizontal drives the sticky Title column shadow).
  let scrollFrame: number | null = null
  function onScroll(event: Event): void {
    if (scrollFrame !== null) return
    const target = event.currentTarget as HTMLElement | null
    if (!target) return
    const top = target.scrollTop
    const left = target.scrollLeft
    scrollFrame = requestAnimationFrame(() => {
      scrollTop = top
      scrolledX = left > 0
      scrollFrame = null
    })
  }

  // Server-affecting sort as a primitive string so the load effect gets an
  // equality cutoff. Synthetic Title sorting is client-side and therefore
  // intentionally excluded. mergedConfig also reads the loaded data (column
  // degrade) and the saved-views cache, both of which are rewritten by the
  // loads below.
  const sortSig = $derived.by(() => {
    const s = tableStore.mergedConfig(tabId).sort[0]
    return s && s.columnName !== TITLE_COLUMN ? `${s.columnName}\u0000${s.direction}` : ''
  })

  // Load saved views + collection data when the tab's server-affecting inputs change.
  $effect(() => {
    const col = $activeCollection
    const t = tab
    if (!col || !t) return
    // Touch reactive deps so this re-runs when they change.
    void t.folderPath
    void t.recursive
    void sortSig
    // The loads read (and on completion write) their own store state. Untracked:
    // depending on those reads loops this effect forever (load → store write →
    // re-run → load), which also wipes in-progress cell edits on every cycle.
    untrack(() => {
      void tableViewsStore.load(col.id, t.folderPath)
      void tableStore.load(tabId, col.id, col.path)
    })
  })

  $effect(() => {
    const root = $activeCollection?.path
    if (root) void cliFeatures.initModules(root)
  })

  // Measure the viewport for virtualization.
  $effect(() => {
    if (!scrollEl) return
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) viewportHeight = entry.contentRect.height
    })
    ro.observe(scrollEl)
    return () => ro.disconnect()
  })

  // Cancel any pending scroll frame on unmount.
  $effect(() => {
    return () => {
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame)
    }
  })

  // Scroll the row affected by an undo/redo into view (the cell flash itself
  // is driven by the store's per-cell state). Filtered-out or collapsed-group
  // rows are skipped silently; the request is always consumed.
  $effect(() => {
    const r = tableHistory.reveal
    if (!r || r.tabId !== tabId) return
    void r.token // repeat undos of the same cell must re-trigger
    const idx = visualRows.findIndex((v) => v.type === 'row' && v.row.path === r.path)
    untrack(() => {
      if (idx >= 0 && scrollEl) {
        // Measure the header offset instead of hardcoding it.
        const rowsEl = scrollEl.querySelector('.rows') as HTMLElement | null
        const base = rowsEl?.offsetTop ?? 0
        const target = base + idx * ROW_HEIGHT - (viewportHeight - ROW_HEIGHT) / 2
        scrollEl.scrollTo({ top: Math.max(0, target) })
        selectedIndex = idx
      }
      tableHistory.clearReveal()
    })
  })

  function openRowDoc(row: CollectionRow): void {
    // openResolvedPath (not bare workspace.openFile): it kicks off content
    // loading via the file-store sync, and in a popped-out table it routes
    // the open to a fresh popup window — this window never renders new tabs.
    openResolvedPath(row.path)
  }

  function blockDirtyDocumentsBeforeComputedRun(): void {
    const dirty = Object.values(workspace.tabs).filter(
      (candidate) => candidate.kind === 'document' && !candidate.isUntitled && candidate.isDirty
    )
    if (dirty.length === 0) return
    throw new Error(
      `Save ${dirty.length === 1 ? `"${dirty[0].title}"` : `${dirty.length} open documents`} before recomputing fields.`
    )
  }

  function handleKeydown(e: KeyboardEvent): void {
    // Keys inside a cell editor belong to the cell — Enter would otherwise
    // bubble here and open the row's document mid-edit.
    const target = e.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    if (visualRows.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      selectedIndex = Math.min(visualRows.length - 1, selectedIndex + 1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      selectedIndex = Math.max(0, selectedIndex - 1)
    } else if (e.key === 'Enter' && selectedIndex >= 0) {
      const v = visualRows[selectedIndex]
      if (v?.type === 'row') openRowDoc(v.row)
    }
  }
</script>

<div
  class="table-view"
  role="grid"
  aria-label="Folder table"
  tabindex="-1"
  onkeydown={handleKeydown}
>
  {#if tab}
    <TableToolbar
      {tabId}
      onsaveview={() => (saveModalOpen = true)}
      onaddcolumn={() => (addColumnModalOpen = true)}
    />

    <!-- No data and no error yet = first load (or about to start): skeleton, never
         a misleading empty state. Reloads with existing data keep the table visible. -->
    {#if !status.data && !status.error}
      <div class="skeleton" role="status" aria-label="Loading table">
        {#each Array(8) as _, i (i)}
          <div class="skeleton-row" style="opacity: {1 - i * 0.11};">
            <span class="skeleton-block title"></span>
            <span class="skeleton-block"></span>
            <span class="skeleton-block"></span>
            <span class="skeleton-block short"></span>
          </div>
        {/each}
      </div>
    {:else if status.error}
      <div class="table-state" role="alert">
        <span class="material-symbols-outlined state-icon error">error</span>
        <span class="state-title">Couldn't load this folder</span>
        <span class="state-hint">{status.error}</span>
        <button class="retry" onclick={() => tableStore.reload(tabId)}>
          <span class="material-symbols-outlined">refresh</span>
          Retry
        </button>
      </div>
    {:else if visualRows.length === 0}
      <div class="table-state">
        <span class="material-symbols-outlined state-icon">table</span>
        <span class="state-title">No markdown files in this folder</span>
        <TableAddRow {tabId} variant="empty" />
      </div>
    {:else}
      <div class="table-scroll" bind:this={scrollEl} onscroll={onScroll} role="presentation">
        <div class="table-inner" class:scrolled-x={scrolledX} style="width: {totalWidth}px;">
          <TableHeader
            {tabId}
            {columns}
            titleWidth={TITLE_WIDTH}
            oneditformula={(column) => (formulaModal = { field: column })}
            oneditlookuprollup={(column) =>
              (lookupRollupModal = {
                kind: column.field_type === 'Lookup' ? 'lookup' : 'rollup',
                field: column
              })}
          />

          <div class="rows" style="height: {virtualState.totalHeight}px;">
            {#each visualRows.slice(virtualState.start, virtualState.end) as item, i (item.key)}
              {@const index = virtualState.start + i}
              <!-- Positioned via `top`, not translateY: a transform would make this row the
                   containing block for position:fixed popovers (DatePicker, PopoverMenu). -->
              <div class="virtual-row" style="top: {index * ROW_HEIGHT}px; height: {ROW_HEIGHT}px;">
                {#if item.type === 'group'}
                  <TableGroupHeader {tabId} group={item.group} width={totalWidth} />
                {:else}
                  <TableRow
                    {tabId}
                    row={item.row}
                    {columns}
                    titleWidth={TITLE_WIDTH}
                    alternate={index % 2 === 1}
                    selected={index === selectedIndex}
                    onselect={() => (selectedIndex = index)}
                    onopen={() => openRowDoc(item.row)}
                  />
                {/if}
              </div>
            {/each}
          </div>

          <!-- Normal-flow sibling of the fixed-height .rows: lands right after the
               last row, scrolls with the grid, and is never virtualized away (an
               in-progress filename survives scrolling). -->
          <TableAddRow {tabId} />
        </div>
      </div>
    {/if}

    {#if saveModalOpen}
      <SaveViewModal {tabId} onclose={() => (saveModalOpen = false)} />
    {/if}
    {#if addColumnModalOpen}
      <AddColumnModal
        {tabId}
        columns={status.data?.columns ?? []}
        onformula={(name) => {
          addColumnModalOpen = false
          formulaModal = { field: null, initialName: name }
        }}
        oncomputed={(kind, name) => {
          addColumnModalOpen = false
          lookupRollupModal = { kind, field: null, initialName: name }
        }}
        onclose={() => (addColumnModalOpen = false)}
      />
    {/if}
    {#if formulaModal && $activeCollection}
      <FormulaModal
        collectionId={$activeCollection.id}
        root={$activeCollection.path}
        scope={formulaScope}
        field={formulaModal.field}
        fields={status.data?.columns ?? []}
        initialName={formulaModal.initialName}
        onbeforemutate={blockDirtyDocumentsBeforeComputedRun}
        onapplied={() => tableStore.reloadAll()}
        onclose={() => (formulaModal = null)}
      />
    {/if}
    {#if lookupRollupModal && $activeCollection}
      <LookupRollupModal
        collectionId={$activeCollection.id}
        root={$activeCollection.path}
        scope={formulaScope}
        kind={lookupRollupModal.kind}
        field={lookupRollupModal.field}
        fields={status.data?.columns ?? []}
        initialName={lookupRollupModal.initialName}
        onbeforemutate={blockDirtyDocumentsBeforeComputedRun}
        onapplied={() => tableStore.reloadAll()}
        onclose={() => (lookupRollupModal = null)}
      />
    {/if}
  {/if}
</div>

<style>
  .table-view {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--color-bg);
    outline: none;
  }

  :global(html[data-theme='light']) .table-view {
    background: var(--color-canvas);
  }

  /* ── Centered empty / error states ──────────────────────────── */
  .table-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2, 8px);
    padding: var(--space-8, 32px);
    text-align: center;
  }

  .state-icon {
    font-size: 40px;
    color: var(--color-text-dim);
    opacity: 0.5;
  }

  .state-icon.error {
    color: var(--color-error);
    opacity: 0.8;
  }

  .state-title {
    color: var(--color-text);
    font-size: var(--text-base, 0.875rem);
    font-weight: var(--weight-medium, 500);
  }

  .state-hint {
    color: var(--color-text-dim);
    font-size: var(--text-sm, 0.75rem);
    max-width: 360px;
  }

  .retry {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-top: var(--space-2, 8px);
    padding: 4px 12px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm, 4px);
    background: var(--color-surface);
    color: var(--color-text);
    cursor: pointer;
    font-size: var(--text-sm, 0.75rem);
    transition:
      background var(--transition-fast, 150ms ease),
      border-color var(--transition-fast, 150ms ease);
  }

  .retry:hover {
    background: var(--color-surface-elevated);
    border-color: var(--color-border-hover);
  }

  .retry .material-symbols-outlined {
    font-size: 15px;
  }

  /* ── Loading skeleton ───────────────────────────────────────── */
  .skeleton {
    padding: var(--space-2, 8px) var(--space-3, 12px);
    overflow: hidden;
  }

  .skeleton-row {
    display: flex;
    align-items: center;
    gap: var(--space-3, 12px);
    height: 36px;
  }

  .skeleton-block {
    height: 12px;
    flex: 1;
    border-radius: var(--radius-sm, 4px);
    background: linear-gradient(
      90deg,
      var(--color-surface) 25%,
      var(--color-surface-elevated) 50%,
      var(--color-surface) 75%
    );
    background-size: 200% 100%;
    animation: shimmer 1.4s ease-in-out infinite;
  }

  .skeleton-block.title {
    flex: 0 0 200px;
  }

  .skeleton-block.short {
    flex: 0 0 80px;
  }

  @keyframes shimmer {
    from {
      background-position: 200% 0;
    }
    to {
      background-position: -200% 0;
    }
  }

  .table-scroll {
    flex: 1;
    overflow: auto;
    position: relative;
    scrollbar-width: thin;
    scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track, transparent);
  }

  .table-scroll::-webkit-scrollbar {
    width: var(--scrollbar-width, 6px);
    height: var(--scrollbar-width, 6px);
  }

  .table-scroll::-webkit-scrollbar-track {
    background: var(--scrollbar-track, transparent);
  }

  .table-scroll::-webkit-scrollbar-thumb {
    background: var(--scrollbar-thumb);
    border-radius: var(--radius-full, 9999px);
  }

  .table-scroll::-webkit-scrollbar-thumb:hover {
    background: var(--scrollbar-thumb-hover, rgba(255, 255, 255, 0.2));
  }

  .table-inner {
    min-width: 100%;
  }

  .rows {
    position: relative;
  }

  .virtual-row {
    position: absolute;
    left: 0;
    width: 100%;
  }

  @media (prefers-reduced-motion: reduce) {
    .skeleton-block {
      animation: none;
      background: var(--color-surface);
    }
    .retry {
      transition: none;
    }
  }
</style>
