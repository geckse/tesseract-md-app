<script lang="ts">
  import { tick } from 'svelte'
  import FileTreeNode from './FileTreeNode.svelte'
  import ShardIcon from './ShardIcon.svelte'
  import {
    fileTree,
    fileTreeLoading,
    fileTreeError,
    fileStateCounts,
    scopedFileCount,
    loadFileTree,
    loadAssetTree,
    expandAll,
    collapseAll,
    expandedPaths,
    selectedFilePath,
    toggleExpanded,
    unifiedTree,
    showAssets,
    createNewFile,
    createNewDirectory,
    removeTreeNode,
    removeAssetNode,
    insertFileNode,
    insertAssetNode
  } from '../stores/files'
  import { activeCollection, activeCollectionId, openInfoModal } from '../stores/collections'
  import { runIngest, ingestRunning } from '../stores/ingest'
  import { favorites, toggleFavorite, retargetFavoritesOnRename } from '../stores/favorites'
  import { openGraphViewForPath, setGraphHighlightedFolder } from '../stores/graph'
  import { get } from 'svelte/store'
  import type { Collection } from '../../preload/api'
  import type {
    FileTree as FileTreeType,
    FileState,
    UnifiedTreeNode,
    MimeCategory,
    ShardInfo
  } from '../types/cli'
  import { workspace } from '../stores/workspace.svelte'
  import { terminalStore } from '../stores/terminal.svelte'
  import { syncFileStoresFromTab } from '../stores/files'
  import {
    calculateVirtualListState,
    scrollToIndex,
    throttleScroll,
    type VirtualListState
  } from '../lib/virtual-list'
  import { requestConfirmation } from '../stores/confirmation'
  import {
    activeScopePath,
    activeShard,
    isPathInShard,
    refreshShards,
    setActiveShard,
    shardsByCollection
  } from '../stores/shards'

  interface FileTreeProps {
    onfileselect?: (detail: { path: string; forceNewTab?: boolean }) => void
    onfolderopen?: (detail: { path: string; recursive?: boolean }) => void
    oncreateshard?: (detail: { path: string }) => void
  }

  let { onfileselect, onfolderopen, oncreateshard }: FileTreeProps = $props()

  function handleAssetSelect(detail: {
    path: string
    mimeCategory: MimeCategory
    fileSize?: number
  }) {
    workspace.openAssetTab(detail.path, detail.mimeCategory, detail.fileSize)
    syncFileStoresFromTab()
  }

  // Reactive subscriptions
  let currentFileTree: FileTreeType | null = $state(null)
  let currentFileTreeLoading: boolean = $state(false)
  let currentFileTreeError: string | null = $state(null)
  let currentFileStateCounts: Record<FileState, number> = $state({
    indexed: 0,
    modified: 0,
    new: 0,
    deleted: 0
  })
  let currentActiveCollection: Collection | null = $state(null)
  let currentIngestRunning: boolean = $state(false)
  let ingestMenuOpen: boolean = $state(false)
  let currentExpandedPaths: Set<string> = $state(new Set())
  let currentSelectedFilePath: string | null = $state(null)
  let currentScopedFileCount = $state(0)
  let currentActiveScopePath: string | null = $state(null)
  let currentActiveShard: ShardInfo | null = $state(null)
  let currentShardsByCollection = $state<Record<string, ShardInfo[]>>({})

  type IndexRecoveryKind = 'missing' | 'corrupted'

  function indexRecoveryKind(error: string | null): IndexRecoveryKind | null {
    if (!error) return null

    const normalized = error.toLowerCase()
    if (
      normalized.includes('index corrupted') ||
      normalized.includes('index format is incompatible') ||
      normalized.includes('archived index was incompatible')
    ) {
      return 'corrupted'
    }
    if (normalized.includes('index not found')) return 'missing'

    return null
  }

  let currentIndexRecoveryKind = $derived(indexRecoveryKind(currentFileTreeError))

  import type { FavoriteEntry } from '../../preload/api'
  let currentFavorites: FavoriteEntry[] = $state([])
  let currentActiveCollectionId: string | null = $state(null)
  favorites.subscribe((v) => (currentFavorites = v))
  activeCollectionId.subscribe((v) => (currentActiveCollectionId = v))

  fileTree.subscribe((v) => (currentFileTree = v))
  fileTreeLoading.subscribe((v) => (currentFileTreeLoading = v))
  fileTreeError.subscribe((v) => (currentFileTreeError = v))
  fileStateCounts.subscribe((v) => (currentFileStateCounts = v))
  activeCollection.subscribe((v) => (currentActiveCollection = v))
  ingestRunning.subscribe((v) => (currentIngestRunning = v))
  expandedPaths.subscribe((v) => (currentExpandedPaths = v))
  selectedFilePath.subscribe((v) => (currentSelectedFilePath = v))
  scopedFileCount.subscribe((v) => (currentScopedFileCount = v))
  activeScopePath.subscribe((v) => (currentActiveScopePath = v))
  activeShard.subscribe((v) => (currentActiveShard = v))
  shardsByCollection.subscribe((v) => (currentShardsByCollection = v))

  let currentShardPaths = $derived(
    new Set(
      currentActiveCollectionId
        ? (currentShardsByCollection[currentActiveCollectionId] ?? []).map((shard) => shard.path)
        : []
    )
  )

  // Unified tree
  let currentUnifiedTree: UnifiedTreeNode | null = $state(null)
  let currentShowAssets: boolean = $state(true)
  unifiedTree.subscribe((v) => (currentUnifiedTree = v))
  showAssets.subscribe((v) => (currentShowAssets = v))

  // New file creation state
  let newFileInput = $state<{ dirPath: string; type: 'file' | 'folder' } | null>(null)
  let newFileInputValue = $state('')
  let newFileError = $state<string | null>(null)

  // Context menu state
  let contextMenuOpen: boolean = $state(false)
  let contextMenuPath: string | null = $state(null)
  let contextMenuIsDir: boolean = $state(false)
  let contextMenuIsAsset: boolean = $state(false)
  let contextMenuMimeCategory: string | undefined = $state(undefined)
  let contextMenuPosition = $state({ x: 0, y: 0 })
  let contextMenuElement: HTMLDivElement | null = $state(null)
  let reindexingFile: string | null = $state(null)

  // Keyboard navigation state
  let focusedNodeIndex: number = $state(-1)
  let treeContentElement: HTMLDivElement | null = $state(null)
  let treeElement: HTMLDivElement | null = $state(null)
  let treeHasFocus: boolean = $state(false)
  let typeaheadQuery = ''
  let lastTypeaheadAt = 0

  // External OS drops copy files into the collection. Internal tree drags
  // carry application/x-mdvdb-path and retain their existing link/open meaning.
  let externalFileDragActive = $state(false)
  let externalDropDirectory = $state('')
  let importingDroppedFiles = $state(false)

  // Virtual list state
  const ITEM_HEIGHT = 28 // Fixed height for each tree row in pixels (matches FileTreeNode height)
  const BUFFER = 20 // Number of items to render above/below viewport
  let scrollTop: number = $state(0)
  let containerHeight: number = $state(600) // Will be updated on mount

  const isMac = navigator.platform.toUpperCase().includes('MAC')

  // Build flat list of visible nodes for keyboard navigation
  interface FlatNode {
    path: string
    isDir: boolean
    isAsset: boolean
    depth: number
    node: UnifiedTreeNode
  }

  function buildFlatNodeList(nodes: UnifiedTreeNode[], depth: number = 0): FlatNode[] {
    const result: FlatNode[] = []
    for (const node of nodes) {
      // The CLI keeps indexed files as deleted tombstones until the next
      // ingest removes them. They are useful for sync accounting, but there is
      // no file on disk to open or act on, so omit them from the tree UI.
      if (!node.is_dir && !node.isAsset && node.state === 'deleted') continue
      result.push({ path: node.path, isDir: node.is_dir, isAsset: node.isAsset, depth, node })
      if (node.is_dir && currentExpandedPaths.has(node.path)) {
        result.push(...buildFlatNodeList(node.children, depth + 1))
      }
    }
    return result
  }

  let flatNodes = $derived.by(() => {
    if (!currentUnifiedTree) return []
    return buildFlatNodeList(currentUnifiedTree.children)
  })

  // Calculate virtual list state for efficient rendering
  let virtualState = $derived.by((): VirtualListState => {
    return calculateVirtualListState(scrollTop, containerHeight, {
      itemHeight: ITEM_HEIGHT,
      totalItems: flatNodes.length,
      buffer: BUFFER
    })
  })

  // Get visible nodes to render with their absolute positions
  interface VisibleNode {
    node: UnifiedTreeNode
    depth: number
    flatIndex: number
  }

  let visibleNodes = $derived.by((): VisibleNode[] => {
    return flatNodes.slice(virtualState.start, virtualState.end).map((flatNode, idx) => ({
      node: flatNode.node,
      depth: flatNode.depth,
      flatIndex: virtualState.start + idx
    }))
  })

  function treeItemId(path: string): string {
    return `file-tree-item-${encodeURIComponent(path)}`
  }

  function focusNode(index: number): void {
    if (flatNodes.length === 0) {
      focusedNodeIndex = -1
      return
    }
    focusedNodeIndex = Math.max(0, Math.min(index, flatNodes.length - 1))
    scrollToFocusedNode()
  }

  function focusNodeByPath(path: string, focusTree = true): void {
    const index = flatNodes.findIndex((node) => node.path === path)
    if (index >= 0) focusNode(index)
    if (focusTree) treeElement?.focus({ preventScroll: true })
  }

  function focusParentNode(index: number): void {
    const currentNode = flatNodes[index]
    if (!currentNode || currentNode.depth === 0) return
    for (let candidate = index - 1; candidate >= 0; candidate--) {
      if (flatNodes[candidate].depth < currentNode.depth) {
        focusNode(candidate)
        return
      }
    }
  }

  function handleTreeFocusOut(event: FocusEvent): void {
    const nextTarget = event.relatedTarget
    if (!(nextTarget instanceof Node) || !treeElement?.contains(nextTarget)) {
      treeHasFocus = false
    }
  }

  function openNode(node: FlatNode, forceNewTab = false): void {
    if (node.isDir) {
      handleFolderClick(node.path)
      onfolderopen?.({ path: node.path })
    } else if (node.isAsset) {
      handleAssetSelect({
        path: node.path,
        mimeCategory: node.node.mimeCategory ?? 'other',
        fileSize: node.node.fileSize
      })
    } else {
      onfileselect?.({ path: node.path, forceNewTab })
    }
  }

  function handleTypeahead(e: KeyboardEvent): boolean {
    if (e.key.length !== 1 || e.altKey || e.ctrlKey || e.metaKey || e.key === ' ') return false
    const now = Date.now()
    typeaheadQuery = now - lastTypeaheadAt > 700 ? e.key : `${typeaheadQuery}${e.key}`
    lastTypeaheadAt = now

    const query = typeaheadQuery.toLocaleLowerCase()
    const searchOrder = [
      ...flatNodes.slice(focusedNodeIndex + 1),
      ...flatNodes.slice(0, focusedNodeIndex + 1)
    ]
    const match = searchOrder.find((node) => node.node.name.toLocaleLowerCase().startsWith(query))
    if (!match) return false
    const index = flatNodes.findIndex((node) => node.path === match.path)
    if (index < 0) return false
    e.preventDefault()
    focusNode(index)
    return true
  }

  // Implements the WAI-ARIA tree keyboard pattern over the visible rows.
  function handleKeyDown(e: KeyboardEvent) {
    if ((!currentFileTree && !currentUnifiedTree) || flatNodes.length === 0) return

    const target = e.target as HTMLElement | null
    if (
      contextMenuOpen ||
      ingestMenuOpen ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
    ) {
      return
    }

    if (focusedNodeIndex < 0) focusedNodeIndex = 0
    const currentNode = flatNodes[focusedNodeIndex]

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        focusNode(focusedNodeIndex + 1)
        break

      case 'ArrowUp':
        e.preventDefault()
        focusNode(focusedNodeIndex - 1)
        break

      case 'ArrowRight': {
        e.preventDefault()
        if (!currentNode?.isDir) break
        if (!currentExpandedPaths.has(currentNode.path)) {
          toggleExpanded(currentNode.path)
        } else {
          const firstChild = flatNodes[focusedNodeIndex + 1]
          if (firstChild && firstChild.depth > currentNode.depth) focusNode(focusedNodeIndex + 1)
        }
        break
      }

      case 'ArrowLeft':
        e.preventDefault()
        if (currentNode?.isDir && currentExpandedPaths.has(currentNode.path)) {
          toggleExpanded(currentNode.path)
        } else {
          focusParentNode(focusedNodeIndex)
        }
        break

      case 'Home':
        e.preventDefault()
        focusNode(0)
        break

      case 'End':
        e.preventDefault()
        focusNode(flatNodes.length - 1)
        break

      case 'Enter':
        e.preventDefault()
        if (currentNode) openNode(currentNode, e.metaKey || e.ctrlKey)
        break

      case ' ':
        e.preventDefault()
        if (currentNode?.isDir) toggleExpanded(currentNode.path)
        else if (currentNode) openNode(currentNode)
        break

      case 'F2':
        e.preventDefault()
        if (currentNode) startRename(currentNode.path, currentNode.isDir)
        break

      case 'ContextMenu':
        e.preventDefault()
        if (currentNode) void openContextMenuForFocusedNode(currentNode)
        break

      case 'F10':
        if (e.shiftKey && currentNode) {
          e.preventDefault()
          void openContextMenuForFocusedNode(currentNode)
        }
        break

      default:
        handleTypeahead(e)
    }
  }

  function scrollToFocusedNode() {
    if (!treeContentElement || focusedNodeIndex < 0) return

    const itemTop = focusedNodeIndex * ITEM_HEIGHT
    const itemBottom = itemTop + ITEM_HEIGHT
    const viewportTop = treeContentElement.scrollTop
    const viewportBottom = viewportTop + containerHeight
    let targetScrollTop = viewportTop

    if (itemTop < viewportTop) {
      targetScrollTop = scrollToIndex(focusedNodeIndex, ITEM_HEIGHT, containerHeight, 'start')
    } else if (itemBottom > viewportBottom) {
      targetScrollTop = scrollToIndex(focusedNodeIndex, ITEM_HEIGHT, containerHeight, 'end')
    }

    if (targetScrollTop !== viewportTop) {
      treeContentElement.scrollTop = Math.max(0, targetScrollTop)
      scrollTop = treeContentElement.scrollTop
    }
  }

  // Throttled scroll handler for performance
  const handleScroll = throttleScroll((scrollTopValue: number) => {
    scrollTop = scrollTopValue
  })

  // Measure container height on mount
  $effect(() => {
    if (treeContentElement) {
      const resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          containerHeight = entry.contentRect.height
        }
      })
      resizeObserver.observe(treeContentElement)
      return () => resizeObserver.disconnect()
    }
  })

  // Reset focus when tree changes
  $effect(() => {
    if (currentFileTree) {
      if (focusedNodeIndex >= flatNodes.length) {
        focusedNodeIndex = Math.max(0, flatNodes.length - 1)
      }
      if (focusedNodeIndex < 0 && flatNodes.length > 0) {
        const selectedIndex = currentSelectedFilePath
          ? flatNodes.findIndex((node) => node.path === currentSelectedFilePath)
          : -1
        focusedNodeIndex = selectedIndex >= 0 ? selectedIndex : 0
      }
    }
  })

  async function openContextMenu(
    path: string,
    isDir: boolean,
    isAsset: boolean,
    mimeCategory: string | undefined,
    x: number,
    y: number
  ): Promise<void> {
    contextMenuOpen = true
    contextMenuPath = path
    contextMenuIsDir = isDir
    contextMenuIsAsset = isAsset
    contextMenuMimeCategory = mimeCategory
    contextMenuPosition = { x: Math.max(8, x), y: Math.max(8, y) }

    await tick()
    if (!contextMenuElement) return

    const rect = contextMenuElement.getBoundingClientRect()
    contextMenuPosition = {
      x: Math.max(8, Math.min(contextMenuPosition.x, window.innerWidth - rect.width - 8)),
      y: Math.max(8, Math.min(contextMenuPosition.y, window.innerHeight - rect.height - 8))
    }
    contextMenuElement
      .querySelector<HTMLButtonElement>('.context-menu-item:not(:disabled)')
      ?.focus()
  }

  function handleNodeContextMenu(detail: {
    path: string
    isDir: boolean
    isAsset: boolean
    mimeCategory?: string
    x: number
    y: number
  }) {
    focusNodeByPath(detail.path, false)
    void openContextMenu(
      detail.path,
      detail.isDir,
      detail.isAsset,
      detail.mimeCategory,
      detail.x,
      detail.y
    )
  }

  function handleTreeBackgroundContextMenu(event: MouseEvent): void {
    event.preventDefault()
    if (!currentActiveCollection) return
    void openContextMenu('', true, false, undefined, event.clientX, event.clientY)
  }

  function handleTreeBackgroundKeyDown(event: KeyboardEvent): void {
    if (event.target !== event.currentTarget) return
    if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
    event.preventDefault()
    const rect = treeContentElement?.getBoundingClientRect()
    void openContextMenu('', true, false, undefined, rect?.left ?? 16, rect?.top ?? 16)
  }

  async function openContextMenuForFocusedNode(node: FlatNode): Promise<void> {
    const item = document.getElementById(treeItemId(node.path))
    const rect = item?.getBoundingClientRect()
    await openContextMenu(
      node.path,
      node.isDir,
      node.isAsset,
      node.node.mimeCategory,
      rect ? rect.left + 28 : 16,
      rect ? rect.bottom : 16
    )
  }

  function closeContextMenu() {
    contextMenuOpen = false
    contextMenuPath = null
  }

  function handleContextMenuKeyDown(event: KeyboardEvent): void {
    if (!contextMenuElement) return
    const items = Array.from(
      contextMenuElement.querySelectorAll<HTMLButtonElement>('.context-menu-item:not(:disabled)')
    )
    if (items.length === 0) return

    const currentIndex = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement))
    let nextIndex: number | null = null
    switch (event.key) {
      case 'ArrowDown':
        nextIndex = (currentIndex + 1) % items.length
        break
      case 'ArrowUp':
        nextIndex = (currentIndex - 1 + items.length) % items.length
        break
      case 'Home':
        nextIndex = 0
        break
      case 'End':
        nextIndex = items.length - 1
        break
      case 'Escape':
      case 'Tab':
        event.preventDefault()
        closeContextMenu()
        treeElement?.focus({ preventScroll: true })
        return
      default:
        return
    }
    if (nextIndex === null) return
    event.preventDefault()
    items[nextIndex].focus()
  }

  function handleOpenInNewTab() {
    if (!contextMenuPath || contextMenuIsDir || contextMenuIsAsset) return
    const filePath = contextMenuPath
    closeContextMenu()
    onfileselect?.({ path: filePath, forceNewTab: true })
  }

  function handleOpenInPopup() {
    if (!contextMenuPath || contextMenuIsDir) return
    const filePath = contextMenuPath
    const isAsset = contextMenuIsAsset
    const mime = contextMenuMimeCategory
    closeContextMenu()
    window.api.openPopup({
      kind: isAsset ? 'asset' : 'document',
      filePath,
      collectionId: currentActiveCollectionId ?? undefined,
      collectionPath: currentActiveCollection?.path,
      mimeCategory: isAsset ? (mime ?? 'other') : undefined
    })
  }

  async function handleRevealInFolder() {
    if (!contextMenuPath || !currentActiveCollection) return
    const absolutePath = `${currentActiveCollection.path}/${contextMenuPath}`
    closeContextMenu()
    try {
      await window.api.showItemInFolder(absolutePath)
    } catch (err) {
      console.error('Reveal in folder failed:', err, 'path:', absolutePath)
    }
  }

  function handleOpenInTerminal() {
    if (contextMenuPath === null || !currentActiveCollection) return
    const path = contextMenuPath
    const isDirectory = contextMenuIsDir
    const collectionRoot = currentActiveCollection.path
    closeContextMenu()
    void terminalStore.createTerminalForCollectionPath(collectionRoot, path, isDirectory)
  }

  async function handleReindexFile() {
    if (!contextMenuPath || !currentActiveCollection || contextMenuIsDir) return
    const filePath = contextMenuPath
    closeContextMenu()
    reindexingFile = filePath
    try {
      await window.api.ingestFile(currentActiveCollection.path, filePath, { reindex: true })
      await loadFileTree()
    } catch (err) {
      console.error('Reindex file failed:', err, 'path:', filePath)
    } finally {
      reindexingFile = null
    }
  }

  async function handleOpenInEditor() {
    if (!contextMenuPath || !currentActiveCollection) return
    const absolutePath = `${currentActiveCollection.path}/${contextMenuPath}`
    closeContextMenu()
    try {
      await window.api.openPath(absolutePath)
    } catch (err) {
      console.error('Open in editor failed:', err)
    }
  }

  async function handleCopyPath() {
    if (!contextMenuPath || !currentActiveCollection) return
    const absolutePath = `${currentActiveCollection.path}/${contextMenuPath}`
    closeContextMenu()
    await window.api.writeToClipboard(absolutePath)
  }

  async function handleCopyRelativePath() {
    if (!contextMenuPath) return
    closeContextMenu()
    await window.api.writeToClipboard(contextMenuPath)
  }

  function isContextMenuFileFavorited(): boolean {
    if (!contextMenuPath || !currentActiveCollectionId) return false
    return currentFavorites.some(
      (f) => f.collectionId === currentActiveCollectionId && f.filePath === contextMenuPath
    )
  }

  async function handleToggleFavorite() {
    if (!contextMenuPath || !currentActiveCollectionId) return
    const filePath = contextMenuPath
    const collectionId = currentActiveCollectionId
    closeContextMenu()
    await toggleFavorite(collectionId, filePath)
  }

  function handleShowInGraph() {
    if (!contextMenuPath) return
    const path = contextMenuPath
    closeContextMenu()
    void openGraphViewForPath(path)
  }

  function handleOpenAsTable() {
    if (!contextMenuIsDir) return
    const path = contextMenuPath || currentActiveScopePath || ''
    const recursive = Boolean(currentActiveScopePath && path === currentActiveScopePath)
    closeContextMenu()
    onfolderopen?.({ path, recursive })
  }

  function handleCreateShardFromFolder() {
    if (!contextMenuPath || !contextMenuIsDir) return
    const path = contextMenuPath
    if (currentShardPaths.has(path)) return
    closeContextMenu()
    oncreateshard?.({ path })
  }

  function handleInformation() {
    if (!contextMenuPath || !contextMenuIsDir || contextMenuIsAsset) return
    const path = contextMenuPath
    closeContextMenu()
    openInfoModal(path)
  }

  // New file/folder creation
  function startNewFile(dirPath: string = '') {
    if (dirPath) {
      expandedPaths.update((paths) => new Set(paths).add(dirPath))
    }
    newFileInput = { dirPath, type: 'file' }
    newFileInputValue = ''
    newFileError = null
  }

  function startNewFolder(dirPath: string = '') {
    if (dirPath) {
      expandedPaths.update((paths) => new Set(paths).add(dirPath))
    }
    newFileInput = { dirPath, type: 'folder' }
    newFileInputValue = ''
    newFileError = null
  }

  async function commitNewFile() {
    if (!newFileInput || !newFileInputValue.trim()) {
      newFileInput = null
      return
    }

    const name = newFileInputValue.trim()
    const validationError = validateNewEntryName(name)
    if (validationError) {
      newFileError = validationError
      return
    }

    try {
      let createdPath: string | null
      if (newFileInput.type === 'file') {
        createdPath = await createNewFile(newFileInput.dirPath, name)
      } else {
        createdPath = await createNewDirectory(newFileInput.dirPath, name)
      }
      newFileInput = null
      newFileError = null
      await tick()
      if (createdPath) focusNodeByPath(createdPath)
    } catch (err) {
      newFileError = err instanceof Error ? err.message : String(err)
    }
  }

  function validateNewEntryName(name: string): string | null {
    if (!name) return 'Enter a name'
    if (name === '.' || name === '..') return 'Choose a different name'
    // eslint-disable-next-line no-control-regex
    if (/[<>:"/\\|?*\x00-\x1f]/.test(name)) return 'Name contains invalid characters'
    if (/[. ]$/.test(name)) return 'Name cannot end with a dot or space'
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name)) {
      return 'That name is reserved by the operating system'
    }
    return null
  }

  function handleNewFileKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault()
      commitNewFile()
    } else if (e.key === 'Escape') {
      newFileInput = null
    }
  }

  function handleContextMenuNewFile() {
    const dirPath = contextMenuIsDir
      ? (contextMenuPath ?? '')
      : (contextMenuPath?.split('/').slice(0, -1).join('/') ?? '')
    closeContextMenu()
    startNewFile(dirPath)
  }

  function handleContextMenuNewFolder() {
    const dirPath = contextMenuIsDir
      ? (contextMenuPath ?? '')
      : (contextMenuPath?.split('/').slice(0, -1).join('/') ?? '')
    closeContextMenu()
    startNewFolder(dirPath)
  }

  // ── Rename (inline, phase 43) ─────────────────────────────────────────

  let renamingPath = $state<string | null>(null)
  let renameInitial = $state('')
  let renameIsDir = $state(false)
  let renameError = $state<string | null>(null)

  function startRename(path: string, isDir: boolean): void {
    const baseName = path.split('/').pop() ?? path
    renamingPath = path
    renameIsDir = isDir
    // Files edit the name without extension (re-appended on commit, like FileNameEditor)
    renameInitial = isDir ? baseName : baseName.replace(/\.[^.]+$/, '')
    renameError = null
  }

  function handleContextMenuRename() {
    if (!contextMenuPath) return
    const path = contextMenuPath
    const isDir = contextMenuIsDir
    closeContextMenu()
    startRename(path, isDir)
  }

  function cancelRename() {
    renamingPath = null
    renameError = null
  }

  async function commitRename(value: string) {
    if (!renamingPath || !currentActiveCollection) {
      cancelRename()
      return
    }
    const oldPath = renamingPath
    const isDir = renameIsDir
    const trimmed = value.trim()

    if (!trimmed || trimmed === renameInitial) {
      cancelRename()
      return
    }
    if (trimmed.includes('/') || trimmed.includes('\\')) {
      renameError = 'Name cannot contain path separators'
      return
    }
    // eslint-disable-next-line no-control-regex
    const invalidChars = /[<>:"|?*\x00-\x1f]/
    if (invalidChars.test(trimmed)) {
      renameError = 'Name contains invalid characters'
      return
    }

    const dir = oldPath.split('/').slice(0, -1).join('/')
    const oldName = oldPath.split('/').pop() ?? oldPath
    const extMatch = isDir ? null : oldName.match(/\.[^.]+$/)
    const ext = extMatch ? extMatch[0] : ''
    const newName = `${trimmed}${ext}`
    const newPath = dir ? `${dir}/${newName}` : newName

    try {
      await window.api.renameFile(
        `${currentActiveCollection.path}/${oldPath}`,
        `${currentActiveCollection.path}/${newPath}`
      )
      // Tree + open tabs update via the handler's synthesized vault event;
      // favorites are app-state and need explicit retargeting.
      if (currentActiveCollectionId) {
        await retargetFavoritesOnRename(currentActiveCollectionId, oldPath, newPath, isDir)
      }
      cancelRename()
    } catch (err) {
      renameError = err instanceof Error ? err.message : String(err)
    }
  }

  // ── Duplicate (files only, phase 43) ──────────────────────────────────

  /** Compute "name copy.ext", "name copy 2.ext", … avoiding existing tree entries. */
  function nextCopyPath(path: string): string {
    const dir = path.split('/').slice(0, -1).join('/')
    const name = path.split('/').pop() ?? path
    const extMatch = name.match(/\.[^.]+$/)
    const ext = extMatch ? extMatch[0] : ''
    const stem = ext ? name.slice(0, -ext.length) : name

    const existing = new Set<string>()
    const collect = (node: UnifiedTreeNode): void => {
      existing.add(node.path)
      for (const child of node.children) collect(child)
    }
    if (currentUnifiedTree) collect(currentUnifiedTree)

    for (let i = 1; ; i++) {
      const suffix = i === 1 ? ' copy' : ` copy ${i}`
      const candidate = dir ? `${dir}/${stem}${suffix}${ext}` : `${stem}${suffix}${ext}`
      if (!existing.has(candidate)) return candidate
    }
  }

  async function handleDuplicate() {
    if (!contextMenuPath || !currentActiveCollection || contextMenuIsDir) return
    const srcPath = contextMenuPath
    const isAsset = contextMenuIsAsset
    const mime = contextMenuMimeCategory
    closeContextMenu()

    const destPath = nextCopyPath(srcPath)
    try {
      // Belt and braces: fs.copyFile overwrites, so probe the destination first
      // (the tree check above covers indexed files; this covers untracked ones).
      const info = await window.api
        .fileInfo(`${currentActiveCollection.path}/${destPath}`)
        .catch(() => null)
      if (info) {
        await window.api.showMessage({
          title: 'Cannot Duplicate File',
          message: `"${destPath}" already exists.`,
          type: 'warning'
        })
        return
      }
      await window.api.copyFile(
        `${currentActiveCollection.path}/${srcPath}`,
        `${currentActiveCollection.path}/${destPath}`
      )
      // copyFile registers an own-write (no vault event) — patch the tree manually
      if (isAsset) {
        insertAssetNode(destPath, (mime as MimeCategory) ?? 'other')
      } else {
        insertFileNode(destPath, 'new')
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      await window.api.showMessage({
        title: 'Duplicate Failed',
        message: `Could not duplicate "${srcPath}".\n\n${msg}`,
        type: 'error'
      })
    }
  }

  async function handleCopyMarkdownRef() {
    if (!contextMenuPath) return
    const name = contextMenuPath.split('/').pop() ?? contextMenuPath
    // Determine if it's an image
    const ext = name.split('.').pop()?.toLowerCase() ?? ''
    const imageExts = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'ico', 'avif']
    const ref = imageExts.includes(ext)
      ? `![${name}](${contextMenuPath})`
      : `[${name}](${contextMenuPath})`
    closeContextMenu()
    await window.api.writeToClipboard(ref)
  }

  async function handleDelete() {
    if (!contextMenuPath || !currentActiveCollection) return
    const path = contextMenuPath
    const isDir = contextMenuIsDir
    const name = path.split('/').pop() ?? path
    closeContextMenu()

    const kind = isDir ? 'folder' : 'file'
    const confirmed = await requestConfirmation({
      title: `Move ${name} to the Trash?`,
      message: `The ${kind} will be removed from this collection and moved to the Trash.`,
      confirmLabel: 'Move to Trash',
      tone: 'danger'
    })
    if (!confirmed) return

    const absolutePath = `${currentActiveCollection.path}/${path}`
    try {
      await window.api.deleteFile(absolutePath)

      const shard = get(activeShard)
      if (isDir && shard && isPathInShard(shard.path, path)) {
        await setActiveShard(null)
      }
      if (isDir && currentActiveCollectionId) {
        void refreshShards(currentActiveCollectionId)
      }

      // Close any open tabs for this file (or files inside a deleted directory)
      for (const [tabId, tab] of Object.entries(workspace.tabs)) {
        if (tab.kind === 'document' || tab.kind === 'asset') {
          const tabPath = tab.filePath
          if (tabPath === path || (isDir && tabPath.startsWith(path + '/'))) {
            const paneId = workspace.findPaneForTab(tabId)
            if (paneId) workspace.closeTab(tabId, paneId)
          }
        }
      }

      // Remove from tree locally — no full reload needed
      removeTreeNode(path)
      removeAssetNode(path)

      // Remove from favorites if it was favorited
      const collectionId = currentActiveCollectionId
      if (collectionId) {
        const currentFavorites = get(favorites)
        const favPaths = isDir
          ? currentFavorites.filter(
              (f) =>
                f.collectionId === collectionId &&
                (f.filePath === path || f.filePath.startsWith(path + '/'))
            )
          : currentFavorites.filter((f) => f.collectionId === collectionId && f.filePath === path)
        for (const fav of favPaths) {
          window.api.removeFavorite(collectionId, fav.filePath).catch(() => {})
        }
        if (favPaths.length > 0) {
          import('../stores/favorites').then(({ loadFavorites }) => loadFavorites())
        }
      }

      syncFileStoresFromTab()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      await window.api.showMessage({
        title: 'Move to Trash Failed',
        message: `Could not move "${name}" to the Trash.\n\n${msg}`,
        type: 'error'
      })
    }
  }

  function toggleShowAssets() {
    showAssets.update((v) => !v)
  }

  async function handleRefresh() {
    await Promise.all([loadFileTree(), loadAssetTree()])
  }

  function totalFiles(): number {
    return Math.max(0, currentScopedFileCount - currentFileStateCounts.deleted)
  }

  function handleIngest() {
    runIngest(false)
  }

  function handleIndexRecovery() {
    void runIngest(currentIndexRecoveryKind === 'corrupted')
  }

  function handleReindex() {
    ingestMenuOpen = false
    runIngest(true)
  }

  function toggleIngestMenu() {
    ingestMenuOpen = !ingestMenuOpen
  }

  function handleClickOutside(e: MouseEvent) {
    if (ingestMenuOpen) {
      const target = e.target as HTMLElement
      if (!target.closest('.ingest-split-btn')) {
        ingestMenuOpen = false
      }
    }
    if (contextMenuOpen) {
      closeContextMenu()
    }
  }

  function handleFolderClick(path: string) {
    setGraphHighlightedFolder(path)
  }

  function resetTreePosition(): void {
    focusedNodeIndex = -1
    treeHasFocus = false
    scrollTop = 0
    treeContentElement?.scrollTo?.({ top: 0 })
  }

  async function handleShardOpen(path: string): Promise<void> {
    if (!currentActiveCollectionId) return
    const shard = (currentShardsByCollection[currentActiveCollectionId] ?? []).find(
      (candidate) => candidate.path === path && candidate.exists
    )
    if (!shard) return

    await setActiveShard(shard.id)
    resetTreePosition()
  }

  async function handleReturnToCollection(): Promise<void> {
    await setActiveShard(null)
    resetTreePosition()
  }

  function isExternalFilesDrag(dataTransfer: DataTransfer | null): dataTransfer is DataTransfer {
    if (!dataTransfer) return false
    if (dataTransfer.types.includes('application/x-mdvdb-path')) return false
    return dataTransfer.types.includes('Files')
  }

  function dropDirectoryForTarget(target: EventTarget | null): string {
    const element = target instanceof Element ? target : null
    const nodeElement = element?.closest<HTMLElement>('[data-tree-node]')
    const nodePath = nodeElement?.dataset.treeNode
    if (!nodePath) return currentActiveScopePath ?? ''

    const node = flatNodes.find((candidate) => candidate.path === nodePath)
    if (!node) return currentActiveScopePath ?? ''
    if (node.isDir) return node.path
    return node.path.split('/').slice(0, -1).join('/')
  }

  function externalDropDestinationLabel(directory: string): string {
    return directory ? `“${directory}”` : 'the collection root'
  }

  function handleExternalFileDragOver(event: DragEvent): void {
    if (
      !currentActiveCollection ||
      !currentActiveCollectionId ||
      !isExternalFilesDrag(event.dataTransfer)
    ) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    externalDropDirectory = dropDirectoryForTarget(event.target)
    externalFileDragActive = true
  }

  function handleExternalFileDragLeave(event: DragEvent): void {
    if (!externalFileDragActive) return
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && treeContentElement?.contains(nextTarget)) return
    externalFileDragActive = false
  }

  async function handleExternalFileDrop(event: DragEvent): Promise<void> {
    const dataTransfer = event.dataTransfer
    if (
      !currentActiveCollection ||
      !currentActiveCollectionId ||
      !isExternalFilesDrag(dataTransfer)
    ) {
      return
    }

    event.preventDefault()
    event.stopPropagation()

    // Snapshot both the files and destination before the first await. A native
    // dialog may outlive the browser's DataTransfer object.
    const droppedFiles = Array.from(dataTransfer.files)
    const targetDirectory = dropDirectoryForTarget(event.target)
    const collectionId = currentActiveCollectionId
    const collectionPath = currentActiveCollection.path
    const collectionName = currentActiveCollection.name
    externalFileDragActive = false
    externalDropDirectory = targetDirectory

    if (droppedFiles.length === 0 || importingDroppedFiles) return

    const destination = externalDropDestinationLabel(targetDirectory)
    const confirmed = await requestConfirmation({
      title:
        droppedFiles.length === 1
          ? `Copy “${droppedFiles[0].name}” into ${destination}?`
          : `Copy ${droppedFiles.length} files into ${destination}?`,
      message: `This will copy ${droppedFiles.length === 1 ? 'the file' : 'these files'} into the “${collectionName}” collection. The original${droppedFiles.length === 1 ? '' : 's'} will not be changed.`,
      confirmLabel: droppedFiles.length === 1 ? 'Copy File' : 'Copy Files',
      cancelLabel: 'Cancel'
    })
    if (!confirmed) return

    importingDroppedFiles = true
    try {
      const imported = await window.api.importDroppedFiles(
        droppedFiles,
        collectionId,
        targetDirectory
      )

      // The native prompt/import can span a collection switch. The main
      // process remains bound to the captured collection id; only patch these
      // renderer stores when they still describe that same collection.
      if (
        currentActiveCollectionId !== collectionId ||
        currentActiveCollection?.path !== collectionPath
      ) {
        return
      }

      for (const file of imported) {
        if (file.kind === 'markdown') {
          insertFileNode(file.relativePath, 'new')
        } else {
          insertAssetNode(file.relativePath, file.mimeCategory ?? 'other', file.size)
        }
      }
    } catch (error) {
      await window.api.showMessage({
        title: 'Copy to Collection Failed',
        message: error instanceof Error ? error.message : String(error),
        type: 'error'
      })
    } finally {
      importingDroppedFiles = false
    }
  }
</script>

<!-- This delegated click listener only closes transient menus. -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="file-tree-container"
  role="region"
  aria-label="Collection files"
  onclick={handleClickOutside}
>
  <!-- Header -->
  <div class="file-tree-header">
    <h2 class="file-tree-title">Files</h2>
    <div class="header-actions">
      <div class="ingest-split-btn">
        <button
          class="ingest-btn"
          onclick={handleIngest}
          title="Index Collection"
          disabled={currentFileTreeLoading || !currentActiveCollection || currentIngestRunning}
        >
          <span class="material-symbols-outlined ingest-icon" class:spinning={currentIngestRunning}>
            {currentIngestRunning ? 'sync' : 'bolt'}
          </span>
          <span class="ingest-label">{currentIngestRunning ? 'Indexing...' : 'Index'}</span>
        </button>
        <button
          class="ingest-chevron"
          onclick={toggleIngestMenu}
          title="More index options"
          disabled={currentFileTreeLoading || !currentActiveCollection || currentIngestRunning}
        >
          <span class="material-symbols-outlined">expand_more</span>
        </button>
        {#if ingestMenuOpen}
          <div class="ingest-menu">
            <button class="ingest-menu-item" onclick={handleReindex}>
              <span class="material-symbols-outlined">restart_alt</span>
              Reindex All
            </button>
          </div>
        {/if}
      </div>
      <button
        class="icon-btn"
        onclick={() => startNewFile(currentActiveScopePath ?? '')}
        title={currentActiveScopePath ? `New File in ${currentActiveScopePath}` : 'New File'}
        disabled={!currentActiveCollection}
      >
        <span class="material-symbols-outlined">note_add</span>
      </button>
      <button
        class="icon-btn"
        onclick={toggleShowAssets}
        title={currentShowAssets ? 'Hide Assets' : 'Show Assets'}
        class:active-toggle={currentShowAssets}
      >
        <span class="material-symbols-outlined"
          >{currentShowAssets ? 'visibility' : 'visibility_off'}</span
        >
      </button>
      <button class="icon-btn" onclick={collapseAll} title="Collapse All">
        <span class="material-symbols-outlined">unfold_less</span>
      </button>
      <button class="icon-btn" onclick={expandAll} title="Expand All">
        <span class="material-symbols-outlined">unfold_more</span>
      </button>
      <button
        class="icon-btn"
        onclick={handleRefresh}
        title="Refresh"
        disabled={currentFileTreeLoading}
      >
        <span class="material-symbols-outlined" class:spinning={currentFileTreeLoading}
          >refresh</span
        >
      </button>
    </div>
  </div>

  {#if currentActiveShard && currentActiveCollection}
    <nav class="file-tree-scope-navigation" aria-label="Shard navigation">
      <button
        class="collection-root-link"
        onclick={handleReturnToCollection}
        title="Back to {currentActiveCollection.name} collection"
        aria-label="Back to {currentActiveCollection.name} collection"
      >
        <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
        <span class="collection-root-name">{currentActiveCollection.name}</span>
        <span class="collection-root-kind">Collection</span>
      </button>
    </nav>
  {/if}

  <!-- Summary -->
  {#if currentFileTree}
    <div class="file-tree-summary">
      <span class="summary-item">{totalFiles()} files</span>
      {#if currentFileStateCounts.modified > 0}
        <span class="summary-item state-modified">{currentFileStateCounts.modified} modified</span>
      {/if}
      {#if currentFileStateCounts.new > 0}
        <span class="summary-item state-new">{currentFileStateCounts.new} new</span>
      {/if}
    </div>
  {/if}

  <!-- Content -->
  <div
    class="file-tree-content"
    class:external-file-drag={externalFileDragActive}
    role="region"
    aria-label="File list"
    bind:this={treeContentElement}
    onscroll={handleScroll}
    oncontextmenu={handleTreeBackgroundContextMenu}
    ondragover={handleExternalFileDragOver}
    ondragleave={handleExternalFileDragLeave}
    ondrop={handleExternalFileDrop}
  >
    {#if newFileInput && currentActiveCollection && !currentFileTreeLoading && !currentFileTreeError}
      <div class="new-file-input-row" style="padding-left: 12px;">
        <span class="material-symbols-outlined new-file-icon">
          {newFileInput.type === 'file' ? 'note_add' : 'create_new_folder'}
        </span>
        {#if newFileInput.dirPath}
          <span class="new-file-parent" title={newFileInput.dirPath}>{newFileInput.dirPath}/</span>
        {/if}
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class="new-file-input"
          class:has-error={!!newFileError}
          type="text"
          placeholder={newFileInput.type === 'file' ? 'filename.md' : 'folder name'}
          bind:value={newFileInputValue}
          onkeydown={handleNewFileKeydown}
          onblur={() => commitNewFile()}
          autofocus
          aria-label={newFileInput.type === 'file' ? 'New file name' : 'New folder name'}
          aria-invalid={newFileError ? 'true' : undefined}
        />
        {#if newFileError}
          <span class="new-file-error" title={newFileError}>
            <span class="material-symbols-outlined">error</span>
          </span>
        {/if}
      </div>
      {#if newFileError}
        <div class="new-file-error-message" role="alert">{newFileError}</div>
      {/if}
    {/if}
    {#if !currentActiveCollection}
      <div class="empty-state">
        <span class="material-symbols-outlined empty-icon">folder_off</span>
        <span class="empty-text">No collection selected</span>
      </div>
    {:else if currentFileTreeLoading}
      <div class="empty-state">
        <span class="material-symbols-outlined empty-icon spinning">hourglass_empty</span>
        <span class="empty-text">Loading files...</span>
      </div>
    {:else if currentFileTreeError}
      {#if currentIndexRecoveryKind}
        <div class="empty-state index-recovery" role="status" aria-live="polite">
          <span class="material-symbols-outlined empty-icon index-recovery-icon" aria-hidden="true">
            database
          </span>
          <strong class="index-recovery-title">
            {currentIndexRecoveryKind === 'corrupted'
              ? 'Rebuild the collection index'
              : 'Index this collection'}
          </strong>
          <span class="empty-text index-recovery-copy">
            {currentIndexRecoveryKind === 'corrupted'
              ? 'The existing index can’t be read. Rebuild it from your Markdown files.'
              : 'Build an index to load your Markdown files and unlock search, graph, and topics.'}
          </span>
          <button
            class="index-recovery-btn"
            onclick={handleIndexRecovery}
            disabled={currentIngestRunning}
          >
            <span
              class="material-symbols-outlined"
              class:spinning={currentIngestRunning}
              aria-hidden="true"
            >
              {currentIngestRunning ? 'sync' : 'bolt'}
            </span>
            {currentIngestRunning
              ? 'Indexing…'
              : currentIndexRecoveryKind === 'corrupted'
                ? 'Rebuild index'
                : 'Build index'}
          </button>
          <button class="retry-btn index-recovery-retry" onclick={handleRefresh}>Try again</button>
        </div>
      {:else}
        <div class="empty-state">
          <span class="material-symbols-outlined empty-icon error-icon">error</span>
          <span class="empty-text">{currentFileTreeError}</span>
          <button class="retry-btn" onclick={handleRefresh}>
            <span class="material-symbols-outlined">refresh</span>
            Retry
          </button>
        </div>
      {/if}
    {:else if currentUnifiedTree && flatNodes.length === 0}
      <div
        class="empty-state"
        role="tree"
        aria-label="Empty collection file tree"
        tabindex="0"
        onkeydown={handleTreeBackgroundKeyDown}
      >
        <span class="material-symbols-outlined empty-icon">description</span>
        <span class="empty-text">No markdown files found</span>
      </div>
    {:else if currentUnifiedTree}
      <div
        bind:this={treeElement}
        class="tree-nodes-virtual"
        role="tree"
        aria-label="Collection file tree"
        aria-describedby="file-tree-keyboard-help"
        aria-activedescendant={flatNodes[focusedNodeIndex]
          ? treeItemId(flatNodes[focusedNodeIndex].path)
          : undefined}
        onkeydown={handleKeyDown}
        onfocusin={() => (treeHasFocus = true)}
        onfocusout={handleTreeFocusOut}
        tabindex="0"
        style="height: {virtualState.totalHeight}px;"
      >
        {#each visibleNodes as { node, depth, flatIndex } (node.path)}
          <div
            class="virtual-node-wrapper"
            role="presentation"
            style="transform: translateY({flatIndex * ITEM_HEIGHT}px); height: {ITEM_HEIGHT}px;"
          >
            <FileTreeNode
              {node}
              {onfileselect}
              onassetselect={handleAssetSelect}
              oncontextmenu={handleNodeContextMenu}
              onfolderclick={handleFolderClick}
              onfolderopen={(path) => onfolderopen?.({ path })}
              onshardopen={handleShardOpen}
              onnodefocus={(path) => focusNodeByPath(path)}
              focusedPath={treeHasFocus ? flatNodes[focusedNodeIndex]?.path : undefined}
              itemId={treeItemId(node.path)}
              {depth}
              noRecursiveRender={true}
              {currentSelectedFilePath}
              {currentExpandedPaths}
              shardPaths={currentShardPaths}
              {renamingPath}
              {renameInitial}
              {renameError}
              onrenamecommit={commitRename}
              onrenamecancel={cancelRename}
            />
          </div>
        {/each}
      </div>
      <span id="file-tree-keyboard-help" class="sr-only">
        Use arrow keys to navigate, Enter to open, Space to expand or collapse folders, F2 to
        rename, and Shift F10 for actions.
      </span>
    {/if}
  </div>
  {#if externalFileDragActive}
    <div class="external-drop-affordance" role="status" aria-live="polite">
      <span class="material-symbols-outlined" aria-hidden="true">file_copy</span>
      <span>Copy to {externalDropDestinationLabel(externalDropDirectory)}</span>
    </div>
  {/if}
</div>

<!-- File context menu -->
{#if contextMenuOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="context-menu-overlay" onclick={closeContextMenu}>
    <div
      bind:this={contextMenuElement}
      class="context-menu"
      role="menu"
      tabindex="-1"
      aria-label={contextMenuPath ? `Actions for ${contextMenuPath}` : 'Collection actions'}
      style="left: {contextMenuPosition.x}px; top: {contextMenuPosition.y}px;"
      onclick={(e) => e.stopPropagation()}
      oncontextmenu={(e) => e.preventDefault()}
      onkeydown={handleContextMenuKeyDown}
    >
      <button role="menuitem" class="context-menu-item" onclick={handleContextMenuNewFile}>
        <span class="material-symbols-outlined">note_add</span>
        New File
      </button>
      <button role="menuitem" class="context-menu-item" onclick={handleContextMenuNewFolder}>
        <span class="material-symbols-outlined">create_new_folder</span>
        New Folder
      </button>
      <button role="menuitem" class="context-menu-item" onclick={handleOpenInTerminal}>
        <span class="material-symbols-outlined">terminal</span>
        Open in Terminal
      </button>
      {#if !contextMenuPath && currentActiveScopePath}
        <div class="context-menu-separator" role="separator"></div>
        <button role="menuitem" class="context-menu-item" onclick={handleOpenAsTable}>
          <span class="material-symbols-outlined">table</span>
          Open Shard as Table
        </button>
      {/if}
      {#if contextMenuPath}
        <div class="context-menu-separator" role="separator"></div>
        {#if !contextMenuIsDir && !contextMenuIsAsset}
          <button role="menuitem" class="context-menu-item" onclick={handleOpenInNewTab}>
            <span class="material-symbols-outlined">tab</span>
            Open in New Tab
          </button>
        {/if}
        {#if !contextMenuIsDir}
          <button role="menuitem" class="context-menu-item" onclick={handleOpenInPopup}>
            <span class="material-symbols-outlined">picture_in_picture_alt</span>
            Open in Popup Window
          </button>
        {/if}
        <button role="menuitem" class="context-menu-item" onclick={handleRevealInFolder}>
          <span class="material-symbols-outlined">folder_open</span>
          {isMac ? 'Reveal in Finder' : 'Reveal in File Explorer'}
        </button>
        {#if !contextMenuIsDir}
          <button role="menuitem" class="context-menu-item" onclick={handleOpenInEditor}>
            <span class="material-symbols-outlined">open_in_new</span>
            Open in Default App
          </button>
        {/if}
        <div class="context-menu-separator" role="separator"></div>
        <button role="menuitem" class="context-menu-item" onclick={handleCopyPath}>
          <span class="material-symbols-outlined">content_copy</span>
          Copy Path
        </button>
        <button role="menuitem" class="context-menu-item" onclick={handleCopyRelativePath}>
          <span class="material-symbols-outlined">content_copy</span>
          Copy Relative Path
        </button>
        {#if contextMenuIsAsset && !contextMenuIsDir}
          <button role="menuitem" class="context-menu-item" onclick={handleCopyMarkdownRef}>
            <span class="material-symbols-outlined">link</span>
            Copy Markdown Reference
          </button>
        {/if}
        {#if contextMenuIsDir}
          <div class="context-menu-separator" role="separator"></div>
          <button role="menuitem" class="context-menu-item" onclick={handleOpenAsTable}>
            <span class="material-symbols-outlined">table</span>
            Open as Table
          </button>
          {#if contextMenuPath && !currentShardPaths.has(contextMenuPath)}
            <button role="menuitem" class="context-menu-item" onclick={handleCreateShardFromFolder}>
              <ShardIcon size={16} />
              Create Shard from Folder…
            </button>
          {/if}
          {#if !contextMenuIsAsset}
            <div class="context-menu-separator" role="separator"></div>
            <button role="menuitem" class="context-menu-item" onclick={handleShowInGraph}>
              <span class="material-symbols-outlined">hub</span>
              Show in Graph
            </button>
            <button role="menuitem" class="context-menu-item" onclick={handleInformation}>
              <span class="material-symbols-outlined">info</span>
              Information
            </button>
          {/if}
        {/if}
        {#if !contextMenuIsDir && !contextMenuIsAsset}
          <div class="context-menu-separator" role="separator"></div>
          <button role="menuitem" class="context-menu-item" onclick={handleToggleFavorite}>
            <span class="material-symbols-outlined">
              {isContextMenuFileFavorited() ? 'heart_minus' : 'heart_plus'}
            </span>
            {isContextMenuFileFavorited() ? 'Remove from Favorites' : 'Add to Favorites'}
          </button>
          <div class="context-menu-separator" role="separator"></div>
          <button
            role="menuitem"
            class="context-menu-item"
            onclick={handleReindexFile}
            disabled={reindexingFile !== null}
          >
            <span
              class="material-symbols-outlined"
              class:spinning={reindexingFile === contextMenuPath}
            >
              {reindexingFile === contextMenuPath ? 'sync' : 'refresh'}
            </span>
            {reindexingFile === contextMenuPath ? 'Reindexing...' : 'Reindex File'}
          </button>
        {/if}
        <div class="context-menu-separator" role="separator"></div>
        <button role="menuitem" class="context-menu-item" onclick={handleContextMenuRename}>
          <span class="material-symbols-outlined">edit</span>
          Rename
        </button>
        {#if !contextMenuIsDir}
          <button role="menuitem" class="context-menu-item" onclick={handleDuplicate}>
            <span class="material-symbols-outlined">file_copy</span>
            Duplicate
          </button>
        {/if}
        <button
          role="menuitem"
          class="context-menu-item context-menu-item-danger"
          onclick={handleDelete}
        >
          <span class="material-symbols-outlined">delete</span>
          Delete
        </button>
      {/if}
    </div>
  </div>
{/if}

<style>
  .file-tree-container {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    outline: none;
    position: relative;
  }

  .file-tree-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-bottom: 1px solid var(--color-border, #27272a);
  }

  .file-tree-title {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--color-text-muted, #a1a1aa);
    margin: 0;
  }

  .header-actions {
    display: flex;
    gap: 2px;
    align-items: center;
  }

  /* --- Split button for Index / Reindex --- */
  .ingest-split-btn {
    position: relative;
    display: flex;
    align-items: center;
  }

  .ingest-btn {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    border: 1px solid var(--color-border, #27272a);
    border-right: none;
    background: none;
    color: var(--color-text-muted, #a1a1aa);
    border-radius: 4px 0 0 4px;
    cursor: pointer;
    padding: 0 8px 0 6px;
    font-size: 11px;
    font-family: inherit;
    font-weight: 500;
    white-space: nowrap;
  }

  .ingest-btn:hover {
    background: var(--overlay-hover, rgba(255, 255, 255, 0.05));
    color: var(--color-text, #fafafa);
  }

  .ingest-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .ingest-icon {
    font-size: 14px;
  }

  .ingest-chevron {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 24px;
    border: 1px solid var(--color-border, #27272a);
    border-left: 1px solid var(--color-border, #27272a);
    background: none;
    color: var(--color-text-muted, #a1a1aa);
    border-radius: 0 4px 4px 0;
    cursor: pointer;
    padding: 0;
  }

  .ingest-chevron:hover {
    background: var(--overlay-hover, rgba(255, 255, 255, 0.05));
    color: var(--color-text, #fafafa);
  }

  .ingest-chevron:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .ingest-chevron .material-symbols-outlined {
    font-size: 16px;
  }

  .ingest-menu {
    position: absolute;
    top: 100%;
    right: 0;
    margin-top: 4px;
    background: var(--color-surface, #161617);
    border: 1px solid var(--color-border, #27272a);
    border-radius: 4px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
    z-index: 50;
    min-width: 120px;
    overflow: hidden;
  }

  .ingest-menu-item {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 6px 10px;
    border: none;
    background: none;
    color: var(--color-text-muted, #a1a1aa);
    font-size: 12px;
    font-family: inherit;
    cursor: pointer;
    white-space: nowrap;
  }

  .ingest-menu-item:hover {
    background: var(--overlay-hover, rgba(255, 255, 255, 0.05));
    color: var(--color-text, #fafafa);
  }

  .ingest-menu-item .material-symbols-outlined {
    font-size: 16px;
  }

  /* --- Icon buttons (collapse, expand, refresh) --- */
  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: none;
    background: none;
    color: var(--color-text-muted, #a1a1aa);
    border-radius: 4px;
    cursor: pointer;
    padding: 0;
  }

  .icon-btn:hover {
    background: var(--overlay-hover, rgba(255, 255, 255, 0.05));
    color: var(--color-text, #fafafa);
  }

  .icon-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .icon-btn .material-symbols-outlined {
    font-size: 16px;
  }

  .spinning {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  .file-tree-summary {
    display: flex;
    gap: 8px;
    padding: 6px 12px;
    font-size: 11px;
    color: var(--color-text-muted, #a1a1aa);
    border-bottom: 1px solid var(--color-border, #27272a);
  }

  .file-tree-scope-navigation {
    flex-shrink: 0;
    padding: 5px 8px;
    border-bottom: 1px solid var(--color-border, #27272a);
    background: var(--color-surface, #161617);
  }

  .collection-root-link {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 6px;
    border: none;
    border-radius: var(--radius-sm, 4px);
    background: transparent;
    color: var(--color-text-muted, #a1a1aa);
    font: inherit;
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .collection-root-link:hover {
    background: var(--overlay-hover, rgba(255, 255, 255, 0.05));
    color: var(--color-text, #fafafa);
  }

  .collection-root-link:focus-visible {
    outline: 1px solid var(--color-primary, #00e5ff);
    outline-offset: -1px;
  }

  .collection-root-link .material-symbols-outlined {
    flex-shrink: 0;
    font-size: 16px;
  }

  .collection-root-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .collection-root-kind {
    margin-left: auto;
    color: var(--color-text-dim, #71717a);
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .summary-item {
    white-space: nowrap;
  }

  .state-modified {
    color: var(--color-warning, #eab308);
  }

  .state-new {
    color: var(--color-info, #3b82f6);
  }

  .file-tree-content {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    scrollbar-width: thin;
    scrollbar-color: var(--overlay-active, rgba(255, 255, 255, 0.1)) transparent;
  }

  .file-tree-content.external-file-drag {
    background: color-mix(in srgb, var(--color-primary, #00e5ff) 7%, transparent);
    box-shadow: inset 0 0 0 2px var(--color-primary, #00e5ff);
  }

  .external-drop-affordance {
    position: absolute;
    z-index: 40;
    top: 50%;
    left: 12px;
    right: 12px;
    transform: translateY(-50%);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    padding: 10px 12px;
    border: 1px solid var(--color-primary, #00e5ff);
    border-radius: 6px;
    background: color-mix(in srgb, var(--color-surface, #161617) 92%, transparent);
    color: var(--color-primary, #00e5ff);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    font-size: 12px;
    font-weight: 600;
    pointer-events: none;
  }

  .external-drop-affordance .material-symbols-outlined {
    font-size: 18px;
  }

  .file-tree-content::-webkit-scrollbar {
    width: 6px;
  }
  .file-tree-content::-webkit-scrollbar-track {
    background: transparent;
  }
  .file-tree-content::-webkit-scrollbar-thumb {
    background: var(--overlay-active, rgba(255, 255, 255, 0.1));
    border-radius: 3px;
  }
  .file-tree-content::-webkit-scrollbar-thumb:hover {
    background: var(--overlay-active, rgba(255, 255, 255, 0.2));
  }

  .tree-nodes-virtual {
    position: relative;
    width: 100%;
    outline: none;
  }

  .virtual-node-wrapper {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    will-change: transform;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 32px 16px;
    gap: 8px;
    color: var(--color-text-muted, #a1a1aa);
  }

  .empty-icon {
    font-size: 32px;
    opacity: 0.5;
  }

  .error-icon {
    color: var(--color-error, #ef4444);
  }

  .empty-text {
    font-size: 13px;
    text-align: center;
  }

  .retry-btn {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 4px;
    padding: 4px 12px;
    font-size: 12px;
    border: 1px solid var(--color-border, #27272a);
    border-radius: 4px;
    background: none;
    color: var(--color-text-muted, #a1a1aa);
    cursor: pointer;
  }

  .retry-btn:hover {
    background: var(--overlay-hover, rgba(255, 255, 255, 0.05));
    color: var(--color-text, #fafafa);
  }

  .retry-btn .material-symbols-outlined {
    font-size: 14px;
  }

  .index-recovery {
    gap: 10px;
    padding: 40px 22px;
  }

  .index-recovery-icon {
    color: var(--color-primary, #00e5ff);
    opacity: 0.9;
  }

  .index-recovery-title {
    color: var(--color-text, #fafafa);
    font-size: 14px;
    font-weight: 600;
    text-align: center;
  }

  .index-recovery-copy {
    max-width: 260px;
    line-height: 1.5;
  }

  .index-recovery-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 132px;
    margin-top: 4px;
    padding: 7px 14px;
    border: 1px solid var(--color-primary, #00e5ff);
    border-radius: 5px;
    background: color-mix(in srgb, var(--color-primary, #00e5ff) 14%, transparent);
    color: var(--color-primary, #00e5ff);
    cursor: pointer;
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
  }

  .index-recovery-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--color-primary, #00e5ff) 22%, transparent);
  }

  .index-recovery-btn:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .index-recovery-btn .material-symbols-outlined {
    font-size: 16px;
  }

  .index-recovery-retry {
    margin-top: 0;
    border-color: transparent;
  }

  /* --- File context menu --- */
  .context-menu-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    z-index: 100;
  }

  .context-menu {
    position: fixed;
    background: var(--color-surface, #161617);
    border: 1px solid var(--color-border, #27272a);
    border-radius: 8px;
    padding: 4px;
    min-width: 180px;
    max-height: calc(100vh - 16px);
    overflow-y: auto;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
    z-index: 101;
  }

  .context-menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 12px;
    border: none;
    background: none;
    border-radius: 4px;
    color: var(--color-text-dim, #71717a);
    font-size: 13px;
    cursor: pointer;
    font-family: inherit;
    transition: all 0.15s;
  }

  .context-menu-item:hover {
    background: var(--color-surface-darker, #0a0a0a);
    color: var(--color-text-white, #fff);
  }

  .context-menu-item:focus-visible {
    outline: 1px solid var(--color-primary, #00e5ff);
    outline-offset: -1px;
    background: var(--color-surface-darker, #0a0a0a);
    color: var(--color-text-white, #fff);
  }

  .context-menu-item:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .context-menu-item-danger {
    color: var(--color-error, #ef4444);
  }

  .context-menu-item-danger:hover {
    background: color-mix(in srgb, var(--color-error, #ef4444) 12%, transparent);
    color: var(--color-error, #ef4444);
  }

  .context-menu-item .material-symbols-outlined {
    font-size: 16px;
  }

  .context-menu-separator {
    height: 1px;
    background: var(--color-border, #27272a);
    margin: 4px 0;
  }

  /* New file inline input */
  .new-file-input-row {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding-right: 8px;
  }

  .new-file-icon {
    font-size: 16px;
    color: var(--color-primary, #00e5ff);
    flex-shrink: 0;
  }

  .new-file-parent {
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--color-text-dim, #71717a);
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: 11px;
    white-space: nowrap;
  }

  .new-file-input {
    flex: 1;
    height: 22px;
    border: 1px solid var(--color-primary, #00e5ff);
    border-radius: 3px;
    background: var(--color-surface-dark, #0a0a0a);
    color: var(--color-text, #e4e4e7);
    font-size: 12px;
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    padding: 0 6px;
    outline: none;
  }

  .new-file-input.has-error {
    border-color: var(--color-error, #ef4444);
  }

  .new-file-error {
    flex-shrink: 0;
  }

  .new-file-error .material-symbols-outlined {
    font-size: 14px;
    color: var(--color-error, #ef4444);
  }

  .new-file-error-message {
    padding: 0 12px 6px 40px;
    color: var(--color-error, #ef4444);
    font-size: 11px;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  /* Asset toggle */
  .active-toggle {
    color: var(--color-primary, #00e5ff) !important;
  }

  @media (prefers-reduced-motion: reduce) {
    .spinning {
      animation: none;
    }

    .context-menu-item {
      transition: none;
    }
  }
</style>
