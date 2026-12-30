<script lang="ts">
  import { onMount } from 'svelte'
  import { get } from 'svelte/store'
  import Editor from './Editor.svelte'
  import WysiwygEditor from './WysiwygEditor.svelte'
  import LazyGraphView from './LazyGraphView.svelte'
  import TableView from './table/TableView.svelte'
  import Terminal from './Terminal.svelte'
  import { terminalStore } from '../stores/terminal.svelte'
  import ImageViewer from './ImageViewer.svelte'
  import PdfViewer from './PdfViewer.svelte'
  import VideoViewer from './VideoViewer.svelte'
  import AssetInfoCard from './AssetInfoCard.svelte'
  import SaveAsModal from './SaveAsModal.svelte'
  import { workspace } from '../stores/workspace.svelte'
  import { requestConfirmation } from '../stores/confirmation'
  import { syncFileStoresFromTab, loadFileTree } from '../stores/files'
  import { syncGraphStoresFromTab } from '../stores/graph'
  import { setupVaultListener, teardownVaultListener } from '../stores/vault-events'
  import {
    setupFileSyncListener,
    teardownFileSyncListener,
    applySavedContentToOpenTabs
  } from '../stores/file-sync'
  import DiffView from './DiffView.svelte'
  import ConvertTypeModal from './ConvertTypeModal.svelte'
  import { saveAsTabId, requestSaveAs, dismissSaveAs } from '../stores/save-as'
  import { collections, activeCollectionId } from '../stores/collections'
  import { loadAccentColors, primaryVariants } from '../stores/accent-color'
  import { applyAccentColor } from '../lib/apply-accent-color'
  import { loadTheme, initSystemPreference, resolvedTheme, themeTokens } from '../stores/theme'
  import { applyTheme } from '../lib/apply-theme'
  import { reinitMermaid } from '../lib/mermaid-renderer'
  import { shortcutManager } from '../lib/shortcuts'
  import { openNewNotePopup } from '../lib/new-note'
  import { markImageChanged, requestImageSave } from '../stores/image-editor'
  import { handleMenuCommand } from '../lib/menu-commands'
  import { loadEditorFontSize, editorFontSize } from '../stores/ui'
  import type { EditorMode } from '../stores/editor'
  import type { PopupInitData, TabTransferData } from '../../preload/api'
  import type { MimeCategory, GraphLevel } from '../types/cli'
  import type { GraphColoringMode } from '../stores/workspace.svelte'
  import {
    activeShardId,
    restoreShardForCollection,
    setupShardInvalidationListener,
    teardownShardInvalidationListener
  } from '../stores/shards'

  interface PopupShellProps {
    urlParams: URLSearchParams
  }

  let { urlParams }: PopupShellProps = $props()

  // ── Parse URL parameters ──────────────────────────────────────────
  // URL params are fixed for the lifetime of a popup window — read once on init.
  // svelte-ignore state_referenced_locally
  const params = urlParams
  const kind = (params.get('kind') ?? 'document') as
    'document' | 'asset' | 'graph' | 'table' | 'terminal'
  const filePath = params.get('filePath') ?? ''
  const collectionId = params.get('collectionId') ?? ''
  const collectionPath = params.get('collectionPath') ?? ''
  const defaultDirectory = params.get('defaultDirectory') ?? undefined
  const initialEditorMode = (params.get('editorMode') ?? 'wysiwyg') as EditorMode
  const popupIsUntitled = params.get('isUntitled') === 'true'
  const mimeCategory = (params.get('mimeCategory') ?? 'other') as MimeCategory
  const initialGraphLevel = (params.get('graphLevel') ?? 'document') as GraphLevel
  const graphColoringMode = (params.get('graphColoringMode') ?? 'cluster') as GraphColoringMode
  const initialShardId = params.get('shardId')
  const initialGraphPathFilter = params.get('graphPathFilter')
  const tableRecursive = params.get('recursive') === 'true'
  const tableViewId = params.get('tableViewId') ?? undefined
  const terminalId = params.get('terminalId') ?? ''
  const terminalTitle = params.get('title') ?? 'Terminal'
  const terminalShell = params.get('shell') ?? ''
  const terminalCwd = params.get('cwd') ?? ''

  // ── Local state ───────────────────────────────────────────────────
  let tabId = $state<string>('')
  let currentEditorMode = $state<EditorMode>(initialEditorMode)
  let fileSize = $state<number | undefined>(undefined)
  let contentReady = $state(false)

  // ── Derived state from workspace ──────────────────────────────────
  const tab = $derived(workspace.tabs[tabId])
  const isDirty = $derived(
    tab?.kind === 'document'
      ? tab.isDirty
      : tab?.kind === 'asset' && tab.mimeCategory === 'image'
        ? tab.isDirty
        : false
  )
  const isUntitled = $derived(tab?.kind === 'document' ? tab.isUntitled : false)
  const title = $derived(
    kind === 'graph'
      ? 'Graph'
      : tab && 'title' in tab
        ? tab.title
        : (filePath.split('/').pop() ?? 'Untitled')
  )

  // ── Save As modal state ──────────────────────────────────────────
  let currentSaveAsTabId: string | null = $state(null)
  saveAsTabId.subscribe((v) => (currentSaveAsTabId = v))

  /** Reapply this popup's cached Graph-menu snapshot when window focus returns. */
  const refreshGraphMenuOnFocus = (): void => {
    void window.api.setMenuContext({ active: true })
  }

  // ── Lifecycle ─────────────────────────────────────────────────────
  onMount(() => {
    // 1. Load theme and accent colors
    loadTheme()
    loadAccentColors()
    loadEditorFontSize()
    const cleanupSystemPref = initSystemPreference()

    let currentResolvedTheme: 'light' | 'dark' = 'dark'
    const unsubTheme = resolvedTheme.subscribe((mode) => {
      currentResolvedTheme = mode
    })
    const unsubThemeTokens = themeTokens.subscribe((tokens) => {
      applyTheme(tokens, currentResolvedTheme)
      reinitMermaid()
    })
    const unsubAccent = primaryVariants.subscribe((variants) => {
      applyAccentColor(variants)
      reinitMermaid()
    })

    // 2. Set active collection directly — skip the full loadCollections() round-trip.
    //    We already have the ID and path from URL params; just set the store.
    if (collectionId) {
      activeCollectionId.set(collectionId)
      // Populate the collections store with a minimal entry so activeCollection resolves
      collections.set([
        { id: collectionId, name: '', path: collectionPath, addedAt: 0, lastOpenedAt: 0 }
      ])
    }

    // 2b. Terminals: adopt the transferred PTY (rebind + scrollback replay)
    //     before the Terminal component mounts.
    if (kind === 'terminal' && terminalId) {
      void terminalStore.adoptTerminal({
        terminalId,
        title: terminalTitle,
        shell: terminalShell,
        cwd: terminalCwd
      })
    }

    // 3. Initialize workspace immediately so the editor mounts fast
    tabId = workspace.initAsPopup(kind, {
      filePath,
      editorMode: initialEditorMode,
      isUntitled: popupIsUntitled,
      mimeCategory,
      graphLevel: initialGraphLevel,
      graphColoringMode,
      graphPathFilter: initialGraphPathFilter,
      recursive: tableRecursive,
      tableViewId,
      terminalId,
      title: terminalTitle
    })
    syncFileStoresFromTab()

    // Graph popups do not run the main-window initialization path. Syncing the
    // popup's active graph tab activates the lazy graph-store load using its
    // level/coloring/scope URL parameters. Resolve the Shard definition first
    // so its immutable id selects analysis while graphPathFilter narrows topology.
    if (kind === 'graph') {
      // App.svelte deliberately skips main-window initialization for popups.
      // Register the same single project-config listener after seeding this
      // popup's collection so external Shard/Topic edits refresh its graph.
      setupShardInvalidationListener()
      const activateGraphPopup = async (): Promise<void> => {
        if (collectionId && initialShardId) {
          await restoreShardForCollection(collectionId, initialShardId)
        } else {
          activeShardId.set(null)
        }
        contentReady = true
        syncGraphStoresFromTab()
      }
      void activateGraphPopup()
      // Main routes only graph-scoped native commands to graph popups.
      window.api.onMenuCommand(handleMenuCommand)
      window.addEventListener('focus', refreshGraphMenuOnFocus)
    } else {
      contentReady = true
      if (kind === 'document') window.api.onMenuCommand(handlePopupDocumentMenuCommand)
    }

    // Untitled notes: load the file tree so the Save As dialog can offer
    // the collection's folders in its directory picker.
    if (kind === 'document' && popupIsUntitled) {
      loadFileTree().catch(() => {})
    }

    // 4. Load file content in the background (skip for untitled — no file on disk)
    if (kind === 'document' && filePath && !popupIsUntitled) {
      const absolutePath = collectionPath ? `${collectionPath}/${filePath}` : filePath
      window.api
        .readFile(absolutePath)
        .then((content) => {
          const docTab = workspace.tabs[tabId]
          if (docTab && docTab.kind === 'document' && !docTab.isDirty) {
            docTab.content = content
            docTab.savedContent = content
            syncFileStoresFromTab()
          }
        })
        .catch(() => {})
    }

    if (kind === 'asset' && filePath) {
      const absolutePath = collectionPath ? `${collectionPath}/${filePath}` : filePath
      window.api
        .fileInfo(absolutePath)
        .then((info) => {
          fileSize = info.size
          const assetTab = workspace.tabs[tabId]
          if (assetTab && assetTab.kind === 'asset') {
            assetTab.fileSize = info.size
          }
        })
        .catch(() => {})
    }

    // 4. Listen for popup:init IPC (dirty content transfer from tab detach)
    window.api.onPopupInit((data: PopupInitData) => {
      if (!tabId) return
      const popupTab = workspace.tabs[tabId]
      if (!popupTab) return
      if (popupTab.kind === 'document') {
        popupTab.content = data.content
        popupTab.savedContent = data.savedContent
        popupTab.isDirty = data.isDirty
      } else if (
        popupTab.kind === 'asset' &&
        popupTab.mimeCategory === 'image' &&
        data.imageEditDraft
      ) {
        popupTab.imageEditDraft = data.imageEditDraft
        popupTab.isDirty = data.isDirty
      }
      syncFileStoresFromTab()
    })

    // 4b. Listen for cross-window file saves (another window saved the same file)
    if (kind === 'document' && filePath) {
      window.api.onFileSavedExternally((data: { path: string; content: string }) => {
        const absolutePath = collectionPath ? `${collectionPath}/${filePath}` : filePath
        if (data.path.replace(/\\/g, '/') !== absolutePath.replace(/\\/g, '/')) return
        applySavedContentToOpenTabs(filePath, data.content)
      })
    }
    if (kind === 'asset' && mimeCategory === 'image' && filePath) {
      window.api.onImageSavedExternally(({ path, result }) => {
        const expected = collectionPath ? `${collectionPath}/${filePath}` : filePath
        if (path.replace(/\\/g, '/') !== expected.replace(/\\/g, '/')) return
        markImageChanged(filePath, result.size)
      })
    }

    // 5. Register Cmd+S for save (documents only)
    const unregisterSave =
      kind === 'document' || (kind === 'asset' && mimeCategory === 'image')
        ? shortcutManager.register({
            key: 's',
            meta: true,
            handler: () => {
              handleSave()
            }
          })
        : null

    // Cmd+N: new untitled note in another popup window
    const unregisterNewNote = shortcutManager.register({
      key: 'n',
      meta: true,
      handler: () => {
        openNewNotePopup()
      }
    })

    shortcutManager.attach()

    // True external edits (agents, other editors) reach this window via the
    // vault watcher broadcast; cross-window app saves via file:saved-externally.
    setupVaultListener({ getCollectionPath: () => collectionPath || null })
    setupFileSyncListener({ getCollectionPath: () => collectionPath || null })

    // Dirty-close guard: App.svelte skips this registration in popup mode,
    // so popups (which can hold dirty editors) answer close requests here.
    window.api.onCloseRequest(() => {
      const dirtyTab = tabId ? workspace.tabs[tabId] : undefined
      const dirtyDocument = dirtyTab?.kind === 'document' && dirtyTab.isDirty
      const dirtyImage =
        dirtyTab?.kind === 'asset' && dirtyTab.mimeCategory === 'image' && dirtyTab.isDirty
      if (!dirtyDocument && !dirtyImage) {
        void window.api.confirmClose()
        return
      }
      void requestConfirmation({
        title: `Close ${dirtyTab.title}?`,
        message: dirtyImage
          ? 'This image has unsaved edits. Discard them and close the window?'
          : 'This document has unsaved changes. Discard them and close the window?',
        confirmLabel: 'Discard and Close',
        cancelLabel: 'Keep Editing',
        tone: 'danger'
      }).then((shouldClose) => {
        if (shouldClose) {
          void window.api.confirmClose()
        } else {
          void window.api.cancelClose()
        }
      })
    })

    return () => {
      unregisterSave?.()
      unregisterNewNote()
      shortcutManager.detach()
      teardownVaultListener()
      teardownFileSyncListener()
      window.api.removePopupInitListener()
      window.api.removeFileSavedExternallyListener()
      window.api.removeImageSavedExternallyListener()
      window.api.removeCloseRequestListener()
      if (kind === 'graph') {
        teardownShardInvalidationListener()
        window.api.removeMenuCommandListener()
        window.removeEventListener('focus', refreshGraphMenuOnFocus)
      } else if (kind === 'document') {
        window.api.removeMenuCommandListener()
      }
      unsubTheme()
      unsubThemeTokens()
      unsubAccent()
      cleanupSystemPref()
    }
  })

  // Update OS window title (shows in dock/taskbar) for dirty indicator
  $effect(() => {
    const prefix = isDirty ? '● ' : ''
    window.api.updatePopupTitle(prefix + title)
  })

  let alwaysOnTop = $state(false)

  async function handleSave(): Promise<void> {
    if (!tabId) return
    const docTab = workspace.tabs[tabId]
    if (docTab?.kind === 'asset' && docTab.mimeCategory === 'image') {
      requestImageSave(tabId)
      return
    }
    if (!docTab || docTab.kind !== 'document') return
    // Untitled notes are always saveable — the editor sync flips isDirty off
    // while content matches lastSavedContent (e.g. a still-empty new note).
    if (!docTab.isDirty && !docTab.isUntitled) return

    // Untitled files need a "Save As" dialog to pick a filename
    if (docTab.isUntitled) {
      requestSaveAs(tabId)
      return
    }

    try {
      const absolutePath = collectionPath ? `${collectionPath}/${docTab.filePath}` : docTab.filePath
      await window.api.writeFile(absolutePath, docTab.content ?? '')
      docTab.savedContent = docTab.content
      docTab.isDirty = false
      syncFileStoresFromTab()
    } catch (err) {
      console.error('Failed to save:', err)
    }
  }

  function handlePopupDocumentMenuCommand(command: import('../../preload/api').MenuCommand): void {
    if (command.id === 'file.save') {
      void handleSave()
      return
    }
    if (command.id === 'view.toggle-editor-mode') {
      handleModeChange(currentEditorMode === 'wysiwyg' ? 'editor' : 'wysiwyg')
      return
    }
    handleMenuCommand(command)
  }

  function handleModeChange(mode: EditorMode): void {
    currentEditorMode = mode
    if (tab && tab.kind === 'document') {
      tab.editorMode = mode
    }
  }

  function handleTogglePin(): void {
    alwaysOnTop = !alwaysOnTop
    window.api.setPopupAlwaysOnTop(alwaysOnTop)
  }

  function handlePopBack(): void {
    if (!tabId) return
    const t = workspace.tabs[tabId]
    if (!t) return

    // Build transfer data
    let data: TabTransferData
    if (t.kind === 'document') {
      const includeContent = t.isDirty || t.isUntitled
      data = {
        kind: 'document',
        filePath: t.filePath,
        editorMode: t.editorMode,
        isDirty: t.isDirty,
        isUntitled: t.isUntitled || undefined,
        content: includeContent ? (t.content ?? '') : null,
        savedContent: includeContent ? (t.savedContent ?? '') : null
      }
    } else if (t.kind === 'asset') {
      data = {
        kind: 'asset',
        filePath: t.filePath,
        mimeCategory: t.mimeCategory,
        isDirty: t.isDirty,
        imageEditDraft: t.isDirty ? t.imageEditDraft : undefined
      }
    } else if (t.kind === 'table') {
      data = {
        kind: 'table',
        filePath: t.folderPath,
        recursive: t.recursive,
        tableViewId: t.activeViewId ?? undefined
      }
    } else if (t.kind === 'terminal') {
      const meta = terminalStore.terminals[t.terminalId]
      data = {
        kind: 'terminal',
        terminalId: t.terminalId,
        title: t.title,
        shell: meta?.shell ?? terminalShell,
        cwd: meta?.cwd ?? terminalCwd
      }
    } else {
      data = {
        kind: 'graph',
        graphLevel: t.graphLevel,
        graphColoringMode: t.graphColoringMode,
        shardId: get(activeShardId),
        graphPathFilter: t.graphPathFilter
      }
    }

    window.api.popBack(data)
  }
</script>

<div class="popup-shell" style="--editor-font-size: {$editorFontSize}px">
  <!-- Thin drag strip: traffic lights on left, mode toggle centered, action buttons right -->
  <div class="popup-drag-strip">
    <div class="drag-strip-center">
      {#if kind === 'document'}
        <div class="popup-mode-toggle">
          <button
            class="mode-btn"
            class:active={currentEditorMode === 'wysiwyg'}
            onclick={() => handleModeChange('wysiwyg')}>Editor</button
          >
          <button
            class="mode-btn"
            class:active={currentEditorMode === 'editor'}
            onclick={() => handleModeChange('editor')}>Raw</button
          >
        </div>
      {/if}
    </div>

    <div class="drag-strip-right">
      <button
        class="strip-btn"
        class:active={alwaysOnTop}
        onclick={handleTogglePin}
        title={alwaysOnTop ? 'Unpin from front' : 'Keep in front'}
      >
        <span class="material-symbols-outlined">push_pin</span>
      </button>
      <button class="strip-btn" onclick={handlePopBack} title="Pop back to main window">
        <span class="material-symbols-outlined">open_in_new_down</span>
      </button>
      {#if isDirty || isUntitled}
        <button class="popup-save-btn" onclick={handleSave}>
          <span>Save</span>
          <kbd class="popup-save-kbd"><span class="kbd-symbol">⌘</span>S</kbd>
        </button>
      {/if}
    </div>
  </div>

  <div class="popup-content">
    {#if contentReady}
      {#if kind === 'document'}
        {#if currentEditorMode === 'editor'}
          <div class="content-region">
            <Editor tabId={tabId || undefined} />
          </div>
        {:else}
          <div class="content-region">
            <WysiwygEditor tabId={tabId || undefined} />
          </div>
        {/if}
      {:else if kind === 'asset'}
        <div class="content-region">
          {#if mimeCategory === 'image'}
            <ImageViewer {filePath} {fileSize} {collectionPath} {tabId} />
          {:else if mimeCategory === 'pdf'}
            <PdfViewer {filePath} {collectionPath} />
          {:else if mimeCategory === 'video'}
            <VideoViewer {filePath} {collectionPath} />
          {:else}
            <AssetInfoCard {filePath} {mimeCategory} {fileSize} {collectionPath} />
          {/if}
        </div>
      {:else if kind === 'graph'}
        <div class="content-region">
          <LazyGraphView paneId="popup-pane" />
        </div>
      {:else if kind === 'table' && tabId}
        <div class="content-region">
          <TableView {tabId} />
        </div>
      {:else if kind === 'terminal' && terminalId}
        <div class="content-region">
          <Terminal {terminalId} />
        </div>
      {/if}
    {:else}
      <div class="loading-state">
        <span class="material-symbols-outlined loading-icon">hourglass_empty</span>
      </div>
    {/if}
  </div>
  <DiffView />
  <ConvertTypeModal />

  {#if currentSaveAsTabId === tabId && tabId}
    <SaveAsModal
      tabId={currentSaveAsTabId}
      {defaultDirectory}
      onclose={() => dismissSaveAs()}
      onsaved={() => syncFileStoresFromTab()}
    />
  {/if}
</div>

<style>
  .popup-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100vw;
    overflow: hidden;
    background: var(--color-bg, #0f0f10);
    color: var(--color-text, #e4e4e7);
    font-family: var(--font-display, 'Space Grotesk', sans-serif);
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }

  .popup-drag-strip {
    height: 28px;
    min-height: 28px;
    display: flex;
    align-items: center;
    -webkit-app-region: drag;
    user-select: none;
    padding: 0 12px;
    background: var(--color-bg, #0f0f10);
    position: relative;
  }

  /* Windows/Linux (Window Controls Overlay): keep the strip buttons clear of
     the native window controls drawn over the top-right corner. */
  :global([data-platform='win32']) .popup-drag-strip,
  :global([data-platform='linux']) .popup-drag-strip {
    padding-right: calc(100vw - env(titlebar-area-width, 100vw) + 12px);
  }

  /* Center element uses absolute positioning so it's truly centered regardless of left/right content */
  .drag-strip-center {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    -webkit-app-region: no-drag;
  }

  .drag-strip-right {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 2px;
    padding-right: 6px;
    -webkit-app-region: no-drag;
  }

  .strip-btn {
    -webkit-app-region: no-drag;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 22px;
    background: transparent;
    border: none;
    border-radius: 4px;
    color: var(--color-text-dim, #71717a);
    cursor: pointer;
    transition:
      color 0.15s ease,
      background 0.15s ease;
  }

  .strip-btn .material-symbols-outlined {
    font-size: 14px;
  }

  .strip-btn:hover {
    color: var(--color-text, #e4e4e7);
    background: var(--color-surface, #161617);
  }

  .strip-btn.active {
    color: var(--color-primary, #00e5ff);
  }

  .popup-save-btn {
    -webkit-app-region: no-drag;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    background: var(--color-primary, #00e5ff);
    color: var(--color-surface-darker, #0a0a0a);
    border: none;
    border-radius: 4px;
    font-weight: 700;
    font-size: 10px;
    cursor: pointer;
    transition: background 0.15s;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    font-family: inherit;
    line-height: 18px;
  }

  .popup-save-btn:hover {
    background: var(--color-primary-dark, #00b8cc);
  }

  .popup-save-kbd {
    display: inline-flex;
    height: 14px;
    align-items: center;
    gap: 1px;
    border-radius: 3px;
    background: rgba(0, 0, 0, 0.15);
    padding: 0 3px;
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: 8px;
    font-weight: 600;
    color: var(--color-surface-darker, #0a0a0a);
    border: none;
  }

  .popup-mode-toggle {
    display: flex;
    background: var(--color-surface, #161617);
    border-radius: 5px;
    padding: 1px;
    gap: 1px;
  }

  .mode-btn {
    -webkit-app-region: no-drag;
    padding: 1px 8px;
    font-size: 10px;
    font-weight: 500;
    font-family: var(--font-display, 'Space Grotesk', sans-serif);
    color: var(--color-text-dim, #71717a);
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    transition: color 0.15s ease;
    white-space: nowrap;
    line-height: 18px;
  }

  .mode-btn:hover {
    color: var(--color-text, #e4e4e7);
  }

  .mode-btn.active {
    background: var(--color-surface-darker, #0a0a0a);
    color: var(--color-text, #e4e4e7);
  }

  @media (prefers-reduced-motion: reduce) {
    .strip-btn,
    .mode-btn {
      transition: none;
    }
  }

  .popup-content {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }

  .content-region {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .loading-state {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-text-dim, #71717a);
  }

  .loading-icon {
    font-size: 32px;
    animation: spin 1.5s linear infinite;
  }

  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .loading-icon {
      animation: none;
    }
  }
</style>
