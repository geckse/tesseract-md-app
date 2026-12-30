<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import * as THREE from 'three'
  import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
  import type { GraphCluster, GraphData, GraphNode } from '../types/cli'
  import { buildTopicTree, layoutTopicTree, type TopicTreeNode } from '../lib/graph-topic-tree'
  import {
    adaptiveGraphLabelBudget,
    selectReadableGraphLabels,
    type GraphLabelCandidate
  } from '../lib/graph-label-layout'
  import { paletteColor, type HarmonicPalette } from '../lib/harmonic-palette'

  interface Props {
    data: GraphData
    topics: GraphCluster[]
    palette: HarmonicPalette
    selected: GraphNode | null
    onselect: (node: GraphNode | null) => void
  }
  let { data, topics, palette, selected, onselect }: Props = $props()
  let topicId = $state<number | null>(null)
  const activeTopic = $derived(topics.find((topic) => topic.id === topicId) ?? topics[0])
  let includeLinked = $state(false)
  let otherLinks = $state(false)
  let depth = $state(4)
  let collapsed: Set<string> = $state(new Set())
  let query = $state('')
  const tree = $derived(buildTopicTree(data, activeTopic?.id ?? -1, includeLinked))
  const nodes = $derived(layoutTopicTree(tree, depth, collapsed))
  const results = $derived(
    query.trim()
      ? tree.nodes
          .filter(
            (node) =>
              node.document &&
              `${node.label} ${node.id}`.toLowerCase().includes(query.trim().toLowerCase())
          )
          .slice(0, 20)
      : []
  )
  let container: HTMLDivElement
  let labels: GraphLabelCandidate[] = $state([])
  let hovered: string | null = $state(null)
  let error = $state('')
  let mounted = $state(false)
  let renderer: THREE.WebGLRenderer
  let controls: OrbitControls
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 100_000)
  const content = new THREE.Group()
  const ray = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  const point = new THREE.Vector3()
  let dots: THREE.InstancedMesh | null = null
  let frame: number | null = null
  let liveNodes: TopicTreeNode[] = []
  let liveById = $state.raw(new Map<string, TopicTreeNode>())
  let gesture: { x: number; y: number } | null = null
  let needsFit = true

  function schedule() {
    if (!mounted || frame !== null || document.hidden) return
    frame = requestAnimationFrame(() => {
      frame = null
      draw()
    })
  }

  function draw() {
    renderer.render(scene, camera)
    const width = container.clientWidth,
      height = container.clientHeight
    const candidates = liveNodes.flatMap((node) => {
      point.set(node.x, node.y, node.z).project(camera)
      if (point.z < -1 || point.z > 1) return []
      const text = node.label.length > 32 ? `${node.label.slice(0, 31)}…` : node.label
      return [
        {
          id: node.id,
          label: text,
          x: ((point.x + 1) * width) / 2,
          y: ((1 - point.y) * height) / 2 - 10,
          importance:
            node.document === null
              ? 1000
              : node.id === hovered || node.document.path === selected?.path
                ? 500
                : 100 - node.depth
        }
      ]
    })
    labels = selectReadableGraphLabels(
      candidates,
      { width, height },
      adaptiveGraphLabelBudget({ width, height }, candidates.length, false)
    )
  }

  function fit() {
    if (!liveNodes.length || !mounted) return
    const box = new THREE.Box3().setFromPoints(
      liveNodes.map((node) => new THREE.Vector3(node.x, node.y, node.z))
    )
    const center = box.getCenter(new THREE.Vector3())
    const radius = Math.max(100, box.getSize(new THREE.Vector3()).length() / 2 + 50)
    const halfFov = Math.min(
      (camera.fov * Math.PI) / 360,
      Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect)
    )
    const distance = radius / Math.sin(halfFov)
    camera.position
      .copy(center)
      .add(new THREE.Vector3(0.28, 0.14, 1).normalize().multiplyScalar(distance))
    camera.far = Math.max(100_000, distance * 4)
    camera.updateProjectionMatrix()
    controls.target.copy(center)
    controls.update()
    schedule()
  }

  function disposeContent() {
    for (const object of [...content.children]) {
      if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
        object.geometry.dispose()
        const materials = Array.isArray(object.material) ? object.material : [object.material]
        materials.forEach((material) => material.dispose())
        if (object instanceof THREE.InstancedMesh) object.dispose()
      }
      content.remove(object)
    }
    dots = null
  }

  function rebuild(visible: TopicTreeNode[], showOther: boolean, color: string) {
    disposeContent()
    liveNodes = visible
    liveById = new Map(visible.map((node) => [node.id, node]))
    const base = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.22)
    const muted = new THREE.Color(
      getComputedStyle(container).getPropertyValue('--color-text-dim').trim() || '#777777'
    )
    dots = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 12, 8),
      new THREE.MeshBasicMaterial(),
      visible.length
    )
    const matrix = new THREE.Matrix4()
    visible.forEach((node, index) => {
      const radius = node.document === null ? 10 : node.document.path === selected?.path ? 7 : 5
      matrix.makeScale(radius, radius, radius).setPosition(node.x, node.y, node.z)
      dots!.setMatrixAt(index, matrix)
      dots!.setColorAt(index, node.document === null || node.member ? base : muted)
    })
    dots.computeBoundingSphere()
    content.add(dots)
    const branches: number[] = [],
      extras: number[] = [],
      memberships: number[] = []
    const append = (buffer: number[], source: TopicTreeNode, target: TopicTreeNode) =>
      buffer.push(source.x, source.y, source.z, target.x, target.y, target.z)
    for (const node of visible) {
      const parent = node.parentId ? liveById.get(node.parentId) : null
      if (parent) append(parent.document ? branches : memberships, parent, node)
    }
    if (showOther)
      for (const link of tree.otherLinks) {
        const source = liveById.get(link.source),
          target = liveById.get(link.target)
        if (source && target) append(extras, source, target)
      }
    for (const [vertices, opacity, dashed] of [
      [branches, 0.6, false],
      [memberships, 0.5, true],
      [extras, 0.13, false]
    ] as const) {
      const geometry = new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.Float32BufferAttribute(vertices, 3)
      )
      const material = dashed
        ? new THREE.LineDashedMaterial({
            color: base,
            transparent: true,
            opacity,
            dashSize: 6,
            gapSize: 5
          })
        : new THREE.LineBasicMaterial({ color: base, transparent: true, opacity })
      const line = new THREE.LineSegments(geometry, material)
      if (dashed) line.computeLineDistances()
      content.add(line)
    }
    if (needsFit) {
      needsFit = false
      fit()
    }
    schedule()
  }

  function chooseTopic(value: number) {
    needsFit = true
    topicId = value
    collapsed = new Set()
    query = ''
  }

  function chooseNode(node: TopicTreeNode) {
    if (!node.document) {
      onselect(null)
      fit()
      return
    }
    onselect(node.document)
  }

  function reveal(node: TopicTreeNode) {
    collapsed = new Set()
    depth = Math.max(depth, node.depth)
    query = ''
    needsFit = true
    chooseNode(node)
  }

  function toggleBranch(id: string) {
    const next = new Set(collapsed)
    const node = liveById.get(id)
    if (node && node.depth >= depth) {
      depth = node.depth + 1
      needsFit = true
      next.delete(id)
    } else if (next.has(id)) next.delete(id)
    else next.add(id)
    collapsed = next
  }

  function pick(event: PointerEvent): TopicTreeNode | undefined {
    if (!dots) return
    const bounds = container.getBoundingClientRect()
    pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      (-(event.clientY - bounds.top) / bounds.height) * 2 + 1
    )
    ray.setFromCamera(pointer, camera)
    const index = ray.intersectObject(dots)[0]?.instanceId
    return index === undefined ? undefined : liveNodes[index]
  }

  onMount(() => {
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      container.prepend(renderer.domElement)
      renderer.domElement.tabIndex = 0
      scene.add(content)
      controls = new OrbitControls(camera, renderer.domElement)
      controls.listenToKeyEvents(renderer.domElement)
      controls.addEventListener('change', schedule)
      const down = (event: PointerEvent) => {
        if (event.button === 0) gesture = { x: event.clientX, y: event.clientY }
      }
      const move = (event: PointerEvent) => {
        hovered = pick(event)?.id ?? null
        schedule()
      }
      const up = (event: PointerEvent) => {
        if (gesture && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 4) {
          const node = pick(event)
          if (node) chooseNode(node)
          else onselect(null)
        }
        gesture = null
      }
      renderer.domElement.addEventListener('pointerdown', down)
      renderer.domElement.addEventListener('pointermove', move)
      renderer.domElement.addEventListener('pointerup', up)
      const observer = new ResizeObserver(() => {
        camera.aspect = Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight)
        camera.updateProjectionMatrix()
        renderer.setSize(container.clientWidth, container.clientHeight)
        fit()
      })
      observer.observe(container)
      mounted = true
      return () => {
        mounted = false
        if (frame !== null) cancelAnimationFrame(frame)
        observer.disconnect()
        controls.dispose()
        disposeContent()
        renderer.dispose()
        renderer.domElement.remove()
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'The 3D tree could not be initialized.'
      renderer?.dispose()
      renderer?.domElement.remove()
    }
  })

  $effect(() => {
    // A context/data change replaces the tree and discards obsolete collapse state.
    const current = tree
    untrack(() => {
      void current
      collapsed = new Set()
      query = ''
      needsFit = true
    })
  })
  $effect(() => {
    if (!mounted) return
    const visible = nodes,
      extra = otherLinks,
      color = paletteColor(palette, activeTopic?.id ?? 0)
    void selected
    untrack(() => rebuild(visible, extra, color))
  })
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      query = ''
      onselect(null)
    }
  }}
/>

<div class="topic-tree">
  <div class="tree-controls">
    <label
      >Root topic <select
        value={activeTopic?.id}
        onchange={(event) => chooseTopic(Number(event.currentTarget.value))}
      >
        {#each topics as topic (topic.id)}<option value={topic.id}
            >{topic.label} ({topic.member_count})</option
          >{/each}
      </select></label
    >
    <label
      >Depth <input
        type="range"
        min="1"
        max={Math.max(1, tree.maxDepth)}
        value={Math.min(depth, tree.maxDepth)}
        oninput={(event) => {
          depth = Number(event.currentTarget.value)
          needsFit = true
        }}
      /></label
    >
    <label class="checkbox"><input type="checkbox" bind:checked={otherLinks} />Other links</label>
    <label class="checkbox"
      ><input type="checkbox" bind:checked={includeLinked} />Linked notes outside topic</label
    >
    <button type="button" onclick={fit}>Fit tree</button>
  </div>
  <div class="search">
    <input
      type="search"
      aria-label="Find a document in this topic tree"
      placeholder="Find a document…"
      bind:value={query}
    />
    {#if query.trim()}
      <div class="results">
        {#each results as node (node.id)}<button type="button" onclick={() => reveal(node)}
            >{node.document?.path}</button
          >{/each}
        {#if !results.length}<span>No matching documents</span>{/if}
      </div>
    {/if}
  </div>
  <div
    class="tree-canvas"
    bind:this={container}
    role="region"
    aria-label={`Link tree rooted at ${activeTopic?.label ?? 'topic'}, ${nodes.length - 1} visible documents`}
    data-tree-node-count={nodes.length}
    data-tree-max-depth={tree.maxDepth}
  >
    {#each labels as label (label.id)}
      {@const node = liveById.get(label.id)}
      {#if node}
        <div
          class="tree-label"
          class:root={!node.document}
          class:selected={node.document?.path === selected?.path}
          style:left={`${label.x}px`}
          style:top={`${label.y}px`}
        >
          <button
            type="button"
            title={node.document?.path ?? `${tree.memberCount} topic members`}
            onclick={() => chooseNode(node)}
            data-graph-export-label>{label.label}</button
          >
          {#if node.children.length}
            <button
              type="button"
              class="branch-toggle"
              aria-label={`${collapsed.has(node.id) || node.depth >= depth ? 'Expand' : 'Collapse'} ${node.label}`}
              onclick={() => toggleBranch(node.id)}
              >{collapsed.has(node.id) || node.depth >= depth ? '+' : '−'}</button
            >
          {/if}
        </div>
      {/if}
    {/each}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
  <p class="hint">
    {nodes.length - 1} of {tree.nodes.length - 1} documents · Dashed lines connect the topic to each linked
    branch. Solid lines follow document links in either direction. Drag to rotate; scroll to zoom.
  </p>
</div>

<style>
  .topic-tree {
    position: absolute;
    inset: 60px 0 0;
    display: flex;
    flex-direction: column;
    color: var(--color-text-main);
    font-size: 12px;
  }
  .tree-controls {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 14px;
    flex-wrap: wrap;
  }
  label {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--color-text-dim);
  }
  select,
  button,
  input[type='search'] {
    border: 1px solid var(--color-border);
    border-radius: 5px;
    padding: 5px 8px;
    background: var(--color-surface);
    color: var(--color-text-main);
    font: inherit;
  }
  select {
    max-width: 230px;
  }
  button {
    cursor: pointer;
  }
  input[type='range'] {
    width: 85px;
  }
  input {
    accent-color: var(--color-primary);
  }
  button:focus-visible,
  input:focus-visible,
  select:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .tree-canvas {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  .tree-canvas :global(canvas) {
    display: block;
  }
  .tree-label {
    position: absolute;
    display: flex;
    transform: translate(-50%, -100%);
    white-space: nowrap;
  }
  .tree-label button {
    padding: 2px 4px;
    border-color: transparent;
    background: var(--color-graph-bg, #0a0a0b);
    font-size: 11px;
  }
  .tree-label.root button,
  .tree-label.selected button {
    border-color: var(--color-primary);
  }
  .tree-label .branch-toggle {
    color: var(--color-primary);
  }
  .search {
    position: relative;
    align-self: flex-start;
    margin: 0 14px;
    z-index: 2;
  }
  .results {
    position: absolute;
    top: 100%;
    left: 0;
    display: flex;
    flex-direction: column;
    min-width: 260px;
    max-height: 240px;
    overflow: auto;
    border: 1px solid var(--color-border);
    background: var(--color-surface);
  }
  .results button {
    text-align: left;
    border: 0;
    overflow-wrap: anywhere;
  }
  .results span {
    padding: 8px;
  }
  .hint {
    margin: 0;
    padding: 10px 14px;
    color: var(--color-text-dim);
    font-size: 11px;
  }
  .error {
    position: absolute;
    top: 40%;
    width: 100%;
    text-align: center;
  }
</style>
