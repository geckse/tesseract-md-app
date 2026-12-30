<script lang="ts">
  import { onDestroy } from 'svelte'
  import { get } from 'svelte/store'
  import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
  import PdfPageOrganizer from './PdfPageOrganizer.svelte'
  import { activeCollection } from '../stores/collections'
  import {
    PDF_EDIT_WARNING,
    buildPdfExtractionPlan,
    pdfDefaultSavePath,
    pdfOutputName,
    type PdfOrganizerPage,
    type PdfOrganizerSource
  } from '../lib/pdf-pages'

  interface Props {
    filePath?: string
    collectionPath?: string
    /** Renderer-owned object URL for an ephemeral file outside a collection. */
    sourceUrl?: string
    /** Canonical source path used only to choose the initial Save As folder. */
    sourcePath?: string
    /** Sender-bound capability used for "Open in Default App". */
    externalId?: string
  }

  const CURRENT_SOURCE_ID = 'current-pdf'

  let { filePath = '', collectionPath, sourceUrl, sourcePath, externalId }: Props = $props()

  let loading = $state(true)
  let rendering = $state(false)
  let error = $state<string | null>(null)
  let operationError = $state<string | null>(null)
  let operationNotice = $state<string | null>(null)
  let totalPages = $state(0)
  let currentPage = $state(1)
  let canvasContainer: HTMLDivElement | null = $state(null)
  let zoom = $state(1.0)
  let pdfDocument: PDFDocumentProxy | null = null
  let loadGeneration = 0
  let renderGeneration = 0
  let sourceSequence = 0

  let organizerOpen = $state(false)
  let organizerPages = $state<PdfOrganizerPage[]>([])
  let organizerSources = $state<PdfOrganizerSource[]>([])
  let selectedPageIds = $state<Set<string>>(new Set())
  let addingPdfs = $state(false)
  let creatingPdf = $state(false)

  const sourceName = $derived((sourcePath || filePath).split(/[\\/]/).at(-1) || 'document.pdf')

  function resolvedSourcePath(): string | null {
    if (sourcePath) return sourcePath
    if (sourceUrl) return null
    const root = collectionPath || get(activeCollection)?.path
    if (!root) return null
    return `${root.replace(/[\\/]+$/, '')}/${filePath.replace(/^[\\/]+/, '')}`
  }

  function defaultSavePath(outputName: string): string {
    return pdfDefaultSavePath(outputName, resolvedSourcePath())
  }

  function base64ToBytes(base64: string): Uint8Array {
    const binaryString = atob(base64)
    const bytes = new Uint8Array(binaryString.length)
    for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i)
    return bytes
  }

  async function loadSourceBytes(): Promise<Uint8Array> {
    if (sourceUrl) {
      const response = await fetch(sourceUrl)
      if (!response.ok) throw new Error(`Could not read PDF (${response.status})`)
      return new Uint8Array(await response.arrayBuffer())
    }

    const collection = get(activeCollection)
    const root = collectionPath || collection?.path
    if (!root) throw new Error('No active collection')
    const absolutePath = `${root.replace(/\/+$/, '')}/${filePath.replace(/^\/+/, '')}`
    return base64ToBytes(await window.api.readBinary(absolutePath))
  }

  async function renderPdf(doc: PDFDocumentProxy, generation: number): Promise<void> {
    const thisRender = ++renderGeneration
    if (canvasContainer) canvasContainer.innerHTML = ''

    for (let i = 1; i <= doc.numPages; i++) {
      if (generation !== loadGeneration || thisRender !== renderGeneration) return
      const page = await doc.getPage(i)
      const naturalViewport = page.getViewport({ scale: 1 })
      const viewerWidth = canvasContainer?.parentElement?.clientWidth ?? 0
      const availableWidth = Math.max(0, viewerWidth - 48)
      const fitScale =
        availableWidth > 0 ? Math.min(1.5, availableWidth / naturalViewport.width) : 1.5
      const viewport = page.getViewport({ scale: fitScale * zoom })

      const pageContainer = document.createElement('div')
      pageContainer.className = 'pdf-page'
      pageContainer.dataset.page = String(i)
      pageContainer.style.width = `${viewport.width}px`
      pageContainer.style.height = `${viewport.height}px`
      pageContainer.style.setProperty('--total-scale-factor', String(viewport.scale))
      pageContainer.style.setProperty('--scale-round-x', '1px')
      pageContainer.style.setProperty('--scale-round-y', '1px')

      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      canvas.className = 'pdf-page-canvas'

      const textLayerContainer = document.createElement('div')
      textLayerContainer.className = 'textLayer'
      textLayerContainer.dataset.page = String(i)
      textLayerContainer.setAttribute('aria-label', `Selectable text for page ${i}`)

      pageContainer.append(canvas, textLayerContainer)
      canvasContainer?.appendChild(pageContainer)

      const ctx = canvas.getContext('2d')
      if (ctx) await page.render({ canvasContext: ctx, viewport }).promise

      try {
        const textContent = await page.getTextContent({
          includeMarkedContent: true,
          disableNormalization: false
        })
        const pdfjsLib = await import('pdfjs-dist')
        const textLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerContainer,
          viewport
        })
        await textLayer.render()
      } catch {
        // Keep the rendered page usable when a malformed PDF has no extractable text layer.
        textLayerContainer.remove()
      }
    }
  }

  async function loadPdf(): Promise<void> {
    const generation = ++loadGeneration
    renderGeneration++
    loading = true
    error = null
    operationError = null
    operationNotice = null
    organizerOpen = false
    void pdfDocument?.destroy()
    pdfDocument = null

    try {
      const bytes = await loadSourceBytes()
      const pdfjsLib = await import('pdfjs-dist')
      const workerUrl = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url)
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl.href

      const doc = await pdfjsLib.getDocument({ data: bytes }).promise
      if (generation !== loadGeneration) {
        void doc.destroy()
        return
      }
      pdfDocument = doc
      totalPages = doc.numPages
      currentPage = Math.max(1, Math.min(currentPage, doc.numPages || 1))
      await renderPdf(doc, generation)
    } catch (err) {
      if (generation === loadGeneration) {
        error = err instanceof Error ? err.message : String(err)
      }
    } finally {
      if (generation === loadGeneration) loading = false
    }
  }

  function handleScroll() {
    if (!canvasContainer) return
    const pages = canvasContainer.querySelectorAll<HTMLElement>('.pdf-page')
    const containerTop = canvasContainer.scrollTop
    const containerMid = containerTop + canvasContainer.clientHeight / 2

    for (const page of pages) {
      const top = page.offsetTop
      const bottom = top + page.offsetHeight
      if (containerMid >= top && containerMid < bottom) {
        currentPage = parseInt(page.dataset.page ?? '1')
        break
      }
    }
  }

  function goToPage(page: number, smooth = true) {
    const target = Math.max(1, Math.min(totalPages, page))
    currentPage = target
    const pageElement = canvasContainer?.querySelector(`.pdf-page[data-page="${target}"]`)
    pageElement?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' })
  }

  async function setZoom(nextZoom: number): Promise<void> {
    if (!pdfDocument || rendering) return
    const pageToRestore = currentPage
    zoom = nextZoom
    rendering = true
    const generation = loadGeneration
    try {
      await renderPdf(pdfDocument, generation)
      goToPage(pageToRestore, false)
    } catch (err) {
      operationError = err instanceof Error ? err.message : String(err)
    } finally {
      rendering = false
    }
  }

  function zoomIn() {
    void setZoom(Math.min(3.0, zoom + 0.25))
  }

  function zoomOut() {
    void setZoom(Math.max(0.5, zoom - 0.25))
  }

  function canvasThumbnail(canvas: HTMLCanvasElement | undefined): string | null {
    if (!canvas) return null
    try {
      const thumbnail = document.createElement('canvas')
      const width = 120
      const scale = width / canvas.width
      thumbnail.width = width
      thumbnail.height = Math.max(1, Math.round(canvas.height * scale))
      const context = thumbnail.getContext('2d')
      if (!context) return null
      context.drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height)
      return thumbnail.toDataURL('image/jpeg', 0.72)
    } catch {
      return null
    }
  }

  async function pageThumbnail(page: PDFPageProxy): Promise<string | null> {
    try {
      const natural = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(0.4, 120 / natural.width) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.ceil(viewport.width))
      canvas.height = Math.max(1, Math.ceil(viewport.height))
      const context = canvas.getContext('2d')
      if (!context) return null
      await page.render({ canvasContext: context, viewport }).promise
      return canvas.toDataURL('image/jpeg', 0.72)
    } catch {
      return null
    }
  }

  function openOrganizer(): void {
    const canvases = canvasContainer?.querySelectorAll<HTMLCanvasElement>('.pdf-page-canvas')
    organizerSources = [{ id: CURRENT_SOURCE_ID, name: sourceName, data: null }]
    organizerPages = Array.from({ length: totalPages }, (_, pageIndex) => ({
      id: `${CURRENT_SOURCE_ID}:${pageIndex}`,
      sourceId: CURRENT_SOURCE_ID,
      sourceName,
      pageIndex,
      thumbnailUrl: canvasThumbnail(canvases?.[pageIndex])
    }))
    selectedPageIds = new Set(organizerPages.map((page) => page.id))
    operationError = null
    organizerOpen = true
  }

  function closeOrganizer(): void {
    if (addingPdfs || creatingPdf) return
    organizerOpen = false
    organizerPages = []
    organizerSources = []
    selectedPageIds = new Set()
  }

  async function addPdfs(): Promise<void> {
    if (addingPdfs) return
    addingPdfs = true
    operationError = null
    try {
      const pickedFiles = await window.api.pickPdfFiles()
      if (pickedFiles.length === 0) return
      const pdfjsLib = await import('pdfjs-dist')
      const newSources: PdfOrganizerSource[] = []
      const newPages: PdfOrganizerPage[] = []

      for (const picked of pickedFiles) {
        const data = Uint8Array.from(picked.data)
        const sourceId = `added-pdf-${++sourceSequence}`
        const doc = await pdfjsLib.getDocument({ data: data.slice() }).promise
        try {
          newSources.push({ id: sourceId, name: picked.name, data })
          for (let pageIndex = 0; pageIndex < doc.numPages; pageIndex++) {
            const page = await doc.getPage(pageIndex + 1)
            newPages.push({
              id: `${sourceId}:${pageIndex}`,
              sourceId,
              sourceName: picked.name,
              pageIndex,
              thumbnailUrl: await pageThumbnail(page)
            })
          }
        } finally {
          void doc.destroy()
        }
      }

      organizerSources = [...organizerSources, ...newSources]
      organizerPages = [...organizerPages, ...newPages]
      selectedPageIds = new Set([...selectedPageIds, ...newPages.map((page) => page.id)])
    } catch (err) {
      operationError = err instanceof Error ? err.message : String(err)
    } finally {
      addingPdfs = false
    }
  }

  function togglePage(id: string): void {
    const next = new Set(selectedPageIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selectedPageIds = next
  }

  function selectAllPages(): void {
    selectedPageIds = new Set(organizerPages.map((page) => page.id))
  }

  function clearSelectedPages(): void {
    selectedPageIds = new Set()
  }

  function movePage(id: string, direction: -1 | 1): void {
    const from = organizerPages.findIndex((page) => page.id === id)
    const to = from + direction
    if (from < 0 || to < 0 || to >= organizerPages.length) return
    const next = [...organizerPages]
    const [page] = next.splice(from, 1)
    next.splice(to, 0, page)
    organizerPages = next
  }

  function reorderPage(sourceId: string, targetId: string): void {
    const from = organizerPages.findIndex((page) => page.id === sourceId)
    const to = organizerPages.findIndex((page) => page.id === targetId)
    if (from < 0 || to < 0 || from === to) return
    const next = [...organizerPages]
    const [page] = next.splice(from, 1)
    next.splice(to, 0, page)
    organizerPages = next
  }

  async function savePages(
    pages: PdfOrganizerPage[],
    sources: PdfOrganizerSource[],
    defaultName: string
  ): Promise<void> {
    if (!pdfDocument || pages.length === 0 || creatingPdf) return
    operationError = null
    operationNotice = null
    creatingPdf = true
    try {
      const confirmed = await window.api.showConfirmation({
        title: 'Save a modified PDF?',
        message: PDF_EDIT_WARNING,
        confirmLabel: 'Continue to Save As',
        cancelLabel: 'Cancel',
        tone: 'danger'
      })
      if (!confirmed) return

      const output = await pdfDocument.extractPages(buildPdfExtractionPlan(pages, sources))
      const result = await window.api.exportSave({
        defaultName,
        content: output,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (result.saved) {
        operationNotice = 'PDF saved'
        organizerOpen = false
        organizerPages = []
        organizerSources = []
        selectedPageIds = new Set()
      }
    } catch (err) {
      operationError = err instanceof Error ? err.message : String(err)
    } finally {
      creatingPdf = false
    }
  }

  function saveCurrentPage(): void {
    const page: PdfOrganizerPage = {
      id: `${CURRENT_SOURCE_ID}:${currentPage - 1}`,
      sourceId: CURRENT_SOURCE_ID,
      sourceName,
      pageIndex: currentPage - 1,
      thumbnailUrl: null
    }
    void savePages(
      [page],
      [{ id: CURRENT_SOURCE_ID, name: sourceName, data: null }],
      defaultSavePath(pdfOutputName(sourceName, [page], false))
    )
  }

  function saveOrganizerSelection(): void {
    const selected = organizerPages.filter((page) => selectedPageIds.has(page.id))
    const hasAddedPdfs = selected.some((page) => page.sourceId !== CURRENT_SOURCE_ID)
    void savePages(
      selected,
      organizerSources,
      defaultSavePath(pdfOutputName(sourceName, selected, hasAddedPdfs))
    )
  }

  function openInDefaultApp(): void {
    if (externalId) {
      void window.api.openExternalFile(externalId)
      return
    }
    const root = collectionPath || get(activeCollection)?.path
    if (!root) return
    const absolutePath = `${root.replace(/\/+$/, '')}/${filePath.replace(/^\/+/, '')}`
    void window.api.openPath(absolutePath)
  }

  $effect(() => {
    void filePath // track dependency
    void collectionPath
    void sourceUrl
    void externalId
    loadPdf()
  })

  onDestroy(() => {
    loadGeneration++
    renderGeneration++
    void pdfDocument?.destroy()
  })
</script>

<div class="pdf-viewer" aria-label={sourceUrl ? 'External PDF preview' : 'PDF preview'}>
  {#if loading}
    <div class="loading">
      <span class="material-symbols-outlined spinning">progress_activity</span>
      <span>Loading PDF...</span>
    </div>
  {:else if error}
    <div class="error">
      <span class="material-symbols-outlined">error</span>
      <span>{error}</span>
    </div>
  {/if}

  <div
    class="canvas-container"
    bind:this={canvasContainer}
    onscroll={handleScroll}
    class:hidden={loading || !!error}
  ></div>

  {#if !loading}
    <div class="toolbar">
      {#if totalPages > 0 && !error}
        <button
          class="tool-btn"
          onclick={() => goToPage(currentPage - 1)}
          disabled={currentPage <= 1}
        >
          <span class="material-symbols-outlined">chevron_left</span>
        </button>
        <span class="page-info">{currentPage} / {totalPages}</span>
        <button
          class="tool-btn"
          onclick={() => goToPage(currentPage + 1)}
          disabled={currentPage >= totalPages}
        >
          <span class="material-symbols-outlined">chevron_right</span>
        </button>
        <div class="separator"></div>
        <button class="tool-btn" onclick={zoomOut} title="Zoom out">
          <span class="material-symbols-outlined">remove</span>
        </button>
        <span class="zoom-level">{Math.round(zoom * 100)}%</span>
        <button class="tool-btn" onclick={zoomIn} title="Zoom in">
          <span class="material-symbols-outlined">add</span>
        </button>
        <div class="separator"></div>
        <button
          class="tool-btn action-button"
          onclick={saveCurrentPage}
          disabled={creatingPdf}
          title="Save current PDF page to a new file"
          aria-label="Save PDF page to"
        >
          <span class="material-symbols-outlined">save_as</span>
          <span>Save PDF Page To…</span>
        </button>
        <button
          class="tool-btn action-button"
          onclick={openOrganizer}
          disabled={creatingPdf}
          title="Select, reorder, or merge PDF pages and save to a new file"
          aria-label="Save PDF pages or merge"
        >
          <span class="material-symbols-outlined">dashboard_customize</span>
          <span>Save PDF Pages / Merge…</span>
        </button>
      {/if}
      <div class="toolbar-spacer"></div>
      {#if operationNotice}
        <span class="operation-notice" aria-live="polite">{operationNotice}</span>
      {/if}
      {#if operationError}
        <span class="operation-error" role="alert" title={operationError}>{operationError}</span>
      {/if}
      <button
        class="tool-btn"
        onclick={openInDefaultApp}
        title="Open in Default App"
        aria-label="Open in Default App"
      >
        <span class="material-symbols-outlined">open_in_new</span>
      </button>
    </div>
  {/if}
</div>

{#if organizerOpen}
  <PdfPageOrganizer
    pages={organizerPages}
    selectedIds={selectedPageIds}
    busy={creatingPdf}
    adding={addingPdfs}
    error={operationError}
    onclose={closeOrganizer}
    onadd={() => void addPdfs()}
    ontoggle={togglePage}
    onselectall={selectAllPages}
    onclear={clearSelectedPages}
    onmove={movePage}
    onreorder={reorderPage}
    onsave={saveOrganizerSelection}
  />
{/if}

<style>
  .pdf-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--color-surface-dark, #0a0a0a);
    user-select: text;
  }

  .canvas-container {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: 24px;
  }

  .canvas-container.hidden {
    display: none;
  }

  .canvas-container :global(.pdf-page) {
    position: relative;
    flex: 0 0 auto;
    overflow: hidden;
    direction: ltr;
    background: white;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
    border-radius: 2px;
  }

  .canvas-container :global(.pdf-page-canvas) {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
  }

  .canvas-container :global(.textLayer) {
    --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
    --min-font-size-inv: calc(1 / var(--min-font-size));

    position: absolute;
    inset: 0;
    z-index: 1;
    overflow: clip;
    color-scheme: only light;
    line-height: 1;
    text-align: initial;
    text-size-adjust: none;
    transform-origin: 0 0;
    user-select: text;
    forced-color-adjust: none;
  }

  .canvas-container :global(.textLayer span),
  .canvas-container :global(.textLayer br) {
    position: absolute;
    color: transparent;
    white-space: pre;
    cursor: text;
    transform-origin: 0 0;
  }

  .canvas-container :global(.textLayer > :not(.markedContent)),
  .canvas-container :global(.textLayer .markedContent span:not(.markedContent)) {
    --font-height: 0;
    --scale-x: 1;
    --rotate: 0deg;

    z-index: 1;
    font-size: calc(var(--text-scale-factor) * var(--font-height));
    transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
  }

  .canvas-container :global(.textLayer .markedContent) {
    display: contents;
  }

  .canvas-container :global(.textLayer span[role='img']) {
    cursor: default;
    user-select: none;
  }

  .canvas-container :global(.textLayer ::selection) {
    background: color-mix(in srgb, var(--color-primary, #00e5ff), transparent 65%);
    color: transparent;
    -webkit-text-fill-color: transparent;
    text-shadow: none;
  }

  .canvas-container :global(.textLayer br::selection) {
    background: transparent;
  }

  .canvas-container :global(.textLayer[data-main-rotation='90']) {
    transform: rotate(90deg) translateY(-100%);
  }

  .canvas-container :global(.textLayer[data-main-rotation='180']) {
    transform: rotate(180deg) translate(-100%, -100%);
  }

  .canvas-container :global(.textLayer[data-main-rotation='270']) {
    transform: rotate(270deg) translateX(-100%);
  }

  :global(.hiddenCanvasElement) {
    position: absolute;
    top: 0;
    left: 0;
    display: none;
    width: 0;
    height: 0;
  }

  .loading,
  .error {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--color-text-dim, #71717a);
    font-size: 14px;
  }

  .error {
    color: var(--color-error, #ef4444);
  }

  .spinning {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    background: var(--color-surface, #161617);
    border-top: 1px solid var(--color-border, #27272a);
    flex-shrink: 0;
  }

  .tool-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: 1px solid var(--color-border, #27272a);
    border-radius: 4px;
    color: var(--color-text-dim, #71717a);
    padding: 2px 6px;
    cursor: pointer;
  }

  .tool-btn:hover:not(:disabled) {
    color: var(--color-text, #e4e4e7);
    border-color: var(--color-text-dim, #71717a);
  }

  .tool-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .tool-btn .material-symbols-outlined {
    font-size: 18px;
  }

  .action-button {
    gap: 5px;
    padding-inline: 8px;
    font-size: 11px;
  }

  .page-info,
  .zoom-level {
    font-size: 12px;
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    color: var(--color-text-dim, #71717a);
    min-width: 50px;
    text-align: center;
  }

  .separator {
    width: 1px;
    height: 20px;
    background: var(--color-border, #27272a);
    margin: 0 4px;
  }

  .toolbar-spacer {
    flex: 1;
  }

  .operation-notice,
  .operation-error {
    max-width: 240px;
    overflow: hidden;
    font-size: 11px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .operation-notice {
    color: var(--color-success, #22c55e);
  }

  .operation-error {
    color: var(--color-error, #ef4444);
  }

  @media (prefers-reduced-motion: reduce) {
    .spinning {
      animation: none;
    }
  }
</style>
