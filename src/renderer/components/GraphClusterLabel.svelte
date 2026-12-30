<script lang="ts">
  interface Props {
    label: string
    count: number
    moveCount?: number
    groupKind?: 'cluster' | 'topic'
    x: number
    y: number
    width: number
    color: string
    pinned: boolean
    muted: boolean
    disabled?: boolean
    onclick: () => void
    onrelease: () => void
    ondragstart: (x: number, y: number) => void
    ondragmove: (x: number, y: number) => void
    ondragend: (cancelled: boolean) => void
    onnudge: (dx: number, dy: number) => void
    onhover: (active: boolean) => void
  }
  let {
    label,
    count,
    moveCount = count,
    groupKind = 'cluster',
    x,
    y,
    width,
    color,
    pinned,
    muted,
    disabled = false,
    onclick,
    onrelease,
    ondragstart,
    ondragmove,
    ondragend,
    onnudge,
    onhover
  }: Props = $props()
  let gesture: { id: number; x: number; y: number } | null = null
  let dragging = $state(false)
  let suppressClick = false
  const documentCount = $derived(`${count} ${count === 1 ? 'document' : 'documents'}`)
  const interactionHint = $derived(
    groupKind === 'topic'
      ? `Click to highlight all ${documentCount}. Drag or use arrow keys to move the ${moveCount} ${moveCount === 1 ? 'document' : 'documents'} grouped here.`
      : 'Drag or use arrow keys to move this cluster.'
  )

  function down(event: PointerEvent) {
    if (disabled || event.button !== 0) return
    event.stopPropagation()
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY }
    suppressClick = false
    if (event.currentTarget) (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  function move(event: PointerEvent) {
    if (!gesture || gesture.id !== event.pointerId) return
    if (!dragging && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= 3) {
      dragging = true
      suppressClick = true
      ondragstart(gesture.x, gesture.y)
    }
    if (dragging) {
      event.preventDefault()
      ondragmove(event.clientX, event.clientY)
    }
  }
  function end(event: PointerEvent) {
    if (!gesture || gesture.id !== event.pointerId) return
    const wasDragging = dragging
    if (wasDragging && event.type === 'pointerup') ondragmove(event.clientX, event.clientY)
    gesture = null
    dragging = false
    if (wasDragging) ondragend(event.type !== 'pointerup')
  }
  function cancel() {
    if (dragging) ondragend(true)
    gesture = null
    dragging = false
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && dragging) {
      event.stopPropagation()
      gesture = null
      dragging = false
      ondragend(true)
      return
    }
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1]
    }
    const direction = directions[event.key]
    if (direction && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      event.stopPropagation()
      const amount = event.shiftKey ? 50 : 15
      onnudge(direction[0] * amount, direction[1] * amount)
    }
  }
</script>

<!-- Window listeners retain the gesture if collision placement reorders a label's DOM node. -->
<svelte:window onpointermove={move} onpointerup={end} onpointercancel={end} onblur={cancel} />

<div
  class="cluster-label"
  class:muted
  class:dragging
  style:left={`${x}px`}
  style:top={`${y}px`}
  style:width={`${width}px`}
  style:color
>
  <button
    type="button"
    class="cluster-handle"
    {disabled}
    title={`${label} · ${documentCount}${pinned ? ' · Position pinned' : ''}. ${interactionHint}`}
    aria-label={`${label}, ${documentCount}${pinned ? ', position pinned' : ''}`}
    onpointerdown={down}
    onkeydown={keydown}
    onclick={() => {
      if (!suppressClick) onclick()
      suppressClick = false
    }}
    onpointerenter={() => onhover(true)}
    onpointerleave={() => onhover(false)}
    onfocus={() => onhover(true)}
    onblur={() => onhover(false)}
  >
    <span class="material-symbols-outlined" aria-hidden="true">drag_indicator</span>
    <span class="label-text" data-graph-export-label>{label}</span><span
      class="count"
      data-graph-export-label>{count}</span
    >
  </button>
  {#if pinned}
    <button
      type="button"
      class="release"
      {disabled}
      onclick={onrelease}
      title={`Release position of ${label}`}
      aria-label={`Release position of ${label}`}
    >
      <span class="material-symbols-outlined" aria-hidden="true">keep</span>
    </button>
  {/if}
</div>

<style>
  .cluster-label {
    position: absolute;
    transform: translate(-50%, -50%);
    display: flex;
    align-items: center;
    z-index: 6;
    border: 1px solid currentColor;
    border-radius: var(--radius-md, 6px);
    background: var(--color-surface, #161617);
    box-shadow: 0 2px 8px #0003;
  }
  .cluster-label.muted {
    opacity: 0.35;
  }
  .cluster-label:hover,
  .cluster-label:focus-within,
  .cluster-label.dragging {
    opacity: 1;
    z-index: 8;
  }
  button {
    color: inherit;
    background: transparent;
    border: 0;
    font: inherit;
  }
  .cluster-handle {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px;
    min-width: 0;
    flex: 1;
    cursor: grab;
    touch-action: none;
    user-select: none;
    font-size: 12px;
  }
  .dragging .cluster-handle {
    cursor: grabbing;
  }
  .label-text {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .count {
    opacity: 0.7;
    font-size: 10px;
    margin-left: auto;
  }
  .material-symbols-outlined {
    font-size: 14px;
  }
  .release {
    padding: 5px;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--color-primary, #00e5ff);
    outline-offset: 2px;
    border-radius: 3px;
  }
  button:disabled {
    cursor: default;
  }
</style>
