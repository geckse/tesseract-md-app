<script lang="ts">
  import type { Component } from 'svelte'
  import { effectiveFieldValue, tableStore } from '../../stores/table.svelte'
  import { workspace } from '../../stores/workspace.svelte'
  import type { CollectionColumn, CollectionRow, JsonValue } from '../../types/cli'
  import type { CellProps } from './cells/types'
  import TitleCell from './cells/TitleCell.svelte'
  import StringCell from './cells/StringCell.svelte'
  import NumberCell from './cells/NumberCell.svelte'
  import BooleanCell from './cells/BooleanCell.svelte'
  import ListCell from './cells/ListCell.svelte'
  import DateCell from './cells/DateCell.svelte'
  import MixedCell from './cells/MixedCell.svelte'
  import JsonCell from './cells/JsonCell.svelte'
  import RelationCell from './cells/RelationCell.svelte'
  import FileCell from './cells/FileCell.svelte'
  import FormulaCell from './cells/FormulaCell.svelte'
  import { requestConfirmation } from '../../stores/confirmation'
  import { cliFeatures } from '../../lib/cli-features.svelte'
  import { isComputedFieldType } from '../../lib/computed-fields'

  interface Props {
    tabId: string
    row: CollectionRow
    columns: CollectionColumn[]
    titleWidth: number
    alternate?: boolean
    selected: boolean
    onselect: () => void
    onopen: () => void
  }
  let {
    tabId,
    row,
    columns,
    titleWidth,
    alternate = false,
    selected,
    onselect,
    onopen
  }: Props = $props()

  const CELLS: Record<string, Component<CellProps>> = {
    String: StringCell,
    Number: NumberCell,
    Boolean: BooleanCell,
    List: ListCell,
    Date: DateCell,
    Mixed: MixedCell,
    Json: JsonCell,
    // Renders regardless of CLI version (never gate rendering — phase 42):
    // without populate the chips fall back to a neutral client parse.
    Relation: RelationCell,
    File: FileCell,
    Formula: FormulaCell,
    Lookup: FormulaCell,
    Rollup: FormulaCell
  }

  // Only one cell per row is in edit mode at a time.
  let editingCol = $state<string | null>(null)

  const readOnly = $derived(row.state === 'deleted')
  const schemaScope = $derived.by(() => {
    const tab = workspace.tabs[tabId]
    return tab?.kind === 'table' && tab.folderPath !== '' ? tab.folderPath : null
  })

  // Lazily augment `new` (unindexed) rows so their on-disk frontmatter is editable.
  $effect(() => {
    if (row.state === 'new' && Object.keys(row.frontmatter ?? {}).length === 0) {
      void tableStore.augmentNewRow(tabId, row.path)
    }
  })

  function cellValue(column: CollectionColumn): JsonValue | undefined {
    return effectiveFieldValue(row, column.name)
  }

  async function confirmDelete(): Promise<void> {
    const confirmed = await requestConfirmation({
      title: 'Move this document to the Trash?',
      message: row.path,
      confirmLabel: 'Move to Trash',
      tone: 'danger'
    })
    if (confirmed) void tableStore.deleteRow(tabId, row.path)
  }

  function startEdit(col: CollectionColumn): void {
    if (readOnly) return
    if (isComputedFieldType(col.field_type)) return
    if (col.field_type === 'File' && !cliFeatures.supportsFileFields) return
    // Boolean cells toggle directly — no edit mode.
    if (col.field_type === 'Boolean') return
    editingCol = col.name
  }

  function handleCommit(col: CollectionColumn, value: JsonValue | null): void {
    editingCol = null
    void tableStore.editCell(tabId, row.path, col.name, value)
  }

  function handleCancel(): void {
    editingCol = null
  }
</script>

<!-- Keyboard interaction lives at the grid level (TableView: arrows + Enter); cells
     own their edit-mode keys. Clicks here are selection sugar only. -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class="row"
  class:alternate
  class:selected
  class:deleted={readOnly}
  role="row"
  aria-selected={selected}
  onclick={onselect}
  tabindex="-1"
>
  <!-- Title cell (pinned-left, not editable in v1) -->
  <div
    class="cell title-cell"
    role="gridcell"
    style="width: {titleWidth}px; min-width: {titleWidth}px;"
  >
    <TitleCell {row} {onopen} ondelete={confirmDelete} />
  </div>

  {#each columns as col (col.name)}
    {@const cs = tableStore.cellState(tabId, row.path, col.name)}
    {@const Cell = CELLS[col.field_type] ?? MixedCell}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      class="cell data-cell"
      tabindex="-1"
      class:numeric={col.field_type === 'Number' ||
        ((col.field_type === 'Formula' || col.field_type === 'Rollup') &&
          col.result_type === 'Number')}
      class:editable={!readOnly &&
        col.field_type !== 'Boolean' &&
        !isComputedFieldType(col.field_type)}
      class:editing={editingCol === col.name}
      class:saving={cs.saving}
      class:errored={!!cs.error}
      role="gridcell"
      title={row.computed_field_errors?.[col.name]?.message ?? cs.error ?? undefined}
      style="width: {tableStore.columnWidth(tabId, col.name)}px; min-width: {tableStore.columnWidth(
        tabId,
        col.name
      )}px;"
      onclick={(e) => {
        e.stopPropagation()
        onselect()
      }}
      onmousedown={(e) => {
        // The second click of a double-click starts native word-selection before
        // dblclick fires; suppress it so entering edit mode doesn't highlight text.
        // Skip while editing so word-selection inside the editor input still works.
        if (e.detail > 1 && editingCol !== col.name) e.preventDefault()
      }}
      ondblclick={() => startEdit(col)}
    >
      <Cell
        column={col}
        value={cellValue(col)}
        editing={!isComputedFieldType(col.field_type) && editingCol === col.name}
        readOnly={readOnly || isComputedFieldType(col.field_type)}
        oncommit={(value) => handleCommit(col, value)}
        oncancel={handleCancel}
        relations={row.relations?.[col.name]}
        root={tableStore.rootFor(tabId)}
        collectionId={tableStore.collectionIdFor(tabId)}
        scope={schemaScope}
        computedError={row.computed_field_errors?.[col.name]}
      />
      {#if cs.saving}
        <span class="saving-dot" aria-hidden="true"></span>
      {/if}
      {#if cs.flash}
        {#key cs.flash}
          <span
            class="flash-overlay"
            aria-hidden="true"
            onanimationend={() => tableStore.clearFlash(tabId, row.path, col.name)}
          ></span>
        {/key}
      {/if}
    </div>
  {/each}
</div>

<style>
  .row {
    --row-canvas: var(--color-bg);
    --row-background: var(--row-canvas);
    --row-hover-background: color-mix(in srgb, var(--color-text) 4%, var(--row-canvas));
    display: flex;
    height: 100%;
    border-bottom: 1px solid var(--color-border);
    background: var(--row-background);
    transition: background var(--transition-fast, 150ms ease);
  }

  :global(html[data-theme='light']) .row {
    --row-canvas: var(--color-canvas);
  }

  :global(html[data-theme='light']) .row.alternate {
    --row-background: var(--color-surface);
  }

  .row:hover {
    background: var(--row-hover-background);
  }

  .row.selected {
    background: color-mix(in srgb, var(--color-primary) 8%, var(--row-canvas));
  }

  .row.deleted .data-cell {
    color: var(--color-text-faint);
    text-decoration: line-through;
  }

  .cell {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 var(--space-2, 8px);
    box-sizing: border-box;
    border-right: 1px solid var(--color-border);
    font-size: var(--text-base, 0.875rem);
    color: var(--color-text);
    overflow: hidden;
  }

  /* Pinned-left Title column: opaque backgrounds so scrolled cells slide under it. */
  .title-cell {
    position: sticky;
    left: 0;
    z-index: 1;
    background: var(--row-background);
    transition: background var(--transition-fast, 150ms ease);
  }

  .row:hover .title-cell {
    background: var(--row-hover-background);
  }

  .row.selected .title-cell {
    background: color-mix(in srgb, var(--color-primary) 8%, var(--row-canvas));
  }

  :global(.table-inner.scrolled-x) .title-cell {
    box-shadow: var(--shadow-sticky-col, 2px 0 8px rgba(0, 0, 0, 0.35));
    clip-path: inset(0 -12px 0 0); /* show the shadow only on the right edge */
  }

  .data-cell.editable {
    cursor: text;
  }

  .data-cell.editable:hover {
    background: var(--overlay-hover);
  }

  .data-cell.numeric {
    justify-content: flex-end;
  }

  .data-cell.editing {
    background: var(--row-canvas);
    box-shadow: inset 0 0 0 1.5px var(--color-primary);
  }

  .data-cell.saving {
    background: var(--color-primary-dim);
  }

  .data-cell.errored {
    box-shadow: inset 0 0 0 1px var(--color-error);
  }

  .saving-dot {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 6px;
    height: 6px;
    border-radius: var(--radius-full, 9999px);
    background: var(--color-primary);
    animation: pulse 1s ease-in-out infinite;
  }

  @keyframes pulse {
    0%,
    100% {
      opacity: 0.4;
    }
    50% {
      opacity: 1;
    }
  }

  /* One-shot undo/redo highlight; cleared store-side via onanimationend. */
  .flash-overlay {
    position: absolute;
    inset: 0;
    background: var(--color-primary-dim);
    opacity: 0;
    pointer-events: none;
    animation: cell-flash 600ms ease-out forwards;
  }

  @keyframes cell-flash {
    from {
      opacity: 0.9;
    }
    to {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .saving-dot {
      animation: none;
    }
    /* Stays at opacity 0 — the lingering flag is invisible and harmless. */
    .flash-overlay {
      animation: none;
    }
    .row,
    .title-cell {
      transition: none;
    }
  }
</style>
