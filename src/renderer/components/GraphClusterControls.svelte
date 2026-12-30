<script lang="ts">
  interface Props {
    groupKind?: 'cluster' | 'topic'
    spacing: number
    pinnedCount: number
    canUndo: boolean
    disabled: boolean
    status: string
    onspacing: (value: number) => void
    onundo: () => void
    onreset: () => void
  }
  let {
    groupKind = 'cluster',
    spacing,
    pinnedCount,
    canUndo,
    disabled,
    status,
    onspacing,
    onundo,
    onreset
  }: Props = $props()
  const showWarning = $derived(status.includes('could not') || status.includes('stopped'))
</script>

<details class="cluster-controls">
  <summary title={`Arrange ${groupKind}s`}
    ><span class="material-symbols-outlined" aria-hidden="true">open_with</span> Arrange</summary
  >
  <div class="arrangement-panel">
    <label
      >{groupKind === 'topic' ? 'Topic' : 'Cluster'} spacing
      <input
        type="range"
        min="20"
        max="160"
        step="5"
        value={spacing}
        {disabled}
        onchange={(event) => onspacing(Number(event.currentTarget.value))}
      /></label
    >
    <p>Drag a {groupKind} label to place it. {pinnedCount} pinned.</p>
    {#if groupKind === 'topic'}
      <p>
        Notes are placed with their strongest topic. Click a label or a topic in the legend to
        highlight all its notes.
      </p>
    {/if}
    <div class="actions">
      <button type="button" disabled={disabled || !canUndo} onclick={onundo}
        >Undo arrangement</button
      >
      <button type="button" {disabled} onclick={onreset}>Reset arrangement</button>
    </div>
  </div>
</details>
<span class:sr-only={!showWarning} class:arrangement-warning={showWarning} role="status"
  >{status}</span
>

<style>
  .cluster-controls {
    position: relative;
    color: var(--color-text, #e4e4e7);
    font-size: 12px;
  }
  summary {
    display: flex;
    gap: 5px;
    align-items: center;
    list-style: none;
    padding: 6px 9px;
    cursor: pointer;
    background: var(--color-surface, #161617);
    border: 1px solid var(--color-border, #27272a);
    border-radius: 6px;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  .material-symbols-outlined {
    font-size: 16px;
  }
  .arrangement-panel {
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    width: 240px;
    padding: 12px;
    background: var(--color-surface, #161617);
    border: 1px solid var(--color-border, #27272a);
    border-radius: 6px;
    z-index: 20;
    box-shadow: 0 4px 16px #0004;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  input {
    width: 100%;
    accent-color: var(--color-primary, #00e5ff);
  }
  p {
    color: var(--color-text-dim, #71717a);
    line-height: 1.5;
    margin: 10px 0;
  }
  .actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  button {
    border: 1px solid var(--color-border, #27272a);
    border-radius: 4px;
    color: inherit;
    background: transparent;
    padding: 6px 8px;
    text-align: left;
    font: inherit;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  summary:focus-visible,
  button:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--color-primary, #00e5ff);
    outline-offset: 2px;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .arrangement-warning {
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    max-width: 320px;
    padding: 10px;
    background: var(--color-surface, #161617);
    color: var(--color-text, #e4e4e7);
    border: 1px solid var(--color-border, #27272a);
    border-radius: 6px;
    font-size: 12px;
  }
</style>
