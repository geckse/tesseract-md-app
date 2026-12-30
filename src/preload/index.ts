import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { ExportResult, ExportSaveRequest, MdvdbApi } from './api'
import { toMessagePortBinaryPayload } from './binary-export'
import {
  COMPUTED_EDITOR_FLUSH_REQUEST_CHANNEL,
  COMPUTED_EDITOR_FLUSH_RESPONSE_CHANNEL,
  COMPUTED_SCHEMA_APPLIED_CHANNEL,
  type ComputedEditorFlushRequest
} from '../shared/computed-editor-flush'

// Flash prevention: synchronously apply theme before any renderer CSS paints.
// ipcRenderer.sendSync blocks until main replies, so data-theme is set before DOM renders.
try {
  const theme = ipcRenderer.sendSync('store:get-theme-sync')
  if (theme && (theme === 'light' || theme === 'dark' || theme === 'auto')) {
    let resolved = theme
    if (theme === 'auto') {
      resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
    document.documentElement.setAttribute('data-theme', resolved)
    document.documentElement.style.setProperty('color-scheme', resolved)
  }
} catch {
  // Ignore — default dark theme from CSS will apply
}

/**
 * Check if an IPC result is a serialized error from wrapHandler.
 * If so, throw it as a proper Error so renderer catch blocks work.
 */
function unwrapResult<T>(result: T): T {
  if (
    typeof result === 'object' &&
    result !== null &&
    'error' in result &&
    (result as Record<string, unknown>).error === true &&
    'type' in result &&
    'message' in result
  ) {
    const err = result as { type: string; message: string }
    throw new Error(`[${err.type}] ${err.message}`)
  }
  return result
}

/** Invoke IPC channel and unwrap serialized errors. */
async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = await ipcRenderer.invoke(channel, ...args)
  return unwrapResult(result) as T
}

/**
 * Send binary exports to main through a MessagePort only after the save path
 * is chosen. Electron 39 cannot transfer ArrayBuffer ownership across its DOM
 * MessagePort → MessagePortMain bridge, so the supported payload is an exact
 * Uint8Array sent through structured clone.
 */
function invokeBinaryExport(request: ExportSaveRequest): Promise<ExportResult> {
  if (typeof request.content === 'string') {
    return invoke('export:save', request)
  }

  const content = toMessagePortBinaryPayload(request.content)
  const channel = new MessageChannel()

  return new Promise<ExportResult>((resolve, reject) => {
    let contentSent = false
    const finish = (callback: () => void): void => {
      channel.port1.onmessage = null
      channel.port1.onmessageerror = null
      channel.port1.close()
      callback()
    }

    channel.port1.onmessage = (event: MessageEvent<unknown>) => {
      const message = event.data
      if (
        typeof message === 'object' &&
        message !== null &&
        'type' in message &&
        (message as { type?: unknown }).type === 'ready'
      ) {
        if (contentSent) {
          finish(() => reject(new Error('The binary export requested its payload twice.')))
          return
        }
        try {
          contentSent = true
          // Do not add `content.buffer` to a transfer list: Electron 39 turns
          // transferred buffers into `null` at the MessagePortMain boundary.
          channel.port1.postMessage(content)
        } catch (error) {
          finish(() => reject(error))
        }
        return
      }

      try {
        if (
          typeof message !== 'object' ||
          message === null ||
          !('type' in message) ||
          (message as { type?: unknown }).type !== 'result' ||
          !('value' in message)
        ) {
          throw new Error('The binary export returned an invalid response.')
        }
        const result = unwrapResult((message as { value: unknown }).value) as ExportResult
        finish(() => resolve(result))
      } catch (error) {
        finish(() => reject(error))
      }
    }
    channel.port1.onmessageerror = () => {
      finish(() => reject(new Error('The binary export could not be transferred.')))
    }
    channel.port1.start()

    try {
      ipcRenderer.postMessage(
        'export:save-binary',
        {
          defaultName: request.defaultName,
          filters: request.filters,
          byteLength: content.byteLength
        },
        [channel.port2]
      )
    } catch (error) {
      finish(() => reject(error))
    }
  })
}

// Maps from user callback -> wrapped ipcRenderer handler so removeTerminal*Listener
// can remove the exact listener without touching others.
type TerminalListener = (event: Electron.IpcRendererEvent, payload: unknown) => void
const terminalDataMap = new WeakMap<(payload: never) => void, TerminalListener>()
const terminalExitMap = new WeakMap<(payload: never) => void, TerminalListener>()
const terminalTitleMap = new WeakMap<(payload: never) => void, TerminalListener>()

const api: MdvdbApi = {
  findCli: () => invoke('cli:find'),
  getCliVersion: () => invoke('cli:version'),
  search: (root, query, options?) => invoke('cli:search', root, query, options),
  status: (root) => invoke('cli:status', root),
  ingest: (root, options?) => invoke('cli:ingest', root, options),
  ingestPreview: (root, options?) => invoke('cli:ingest-preview', root, options),
  onIngestEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, data: unknown): void => {
      callback(data as Parameters<typeof callback>[0])
    }
    ipcRenderer.on('cli:ingest-event', listener)
    return () => ipcRenderer.removeListener('cli:ingest-event', listener)
  },
  tree: (root, path?) => invoke('cli:tree', root, path),
  getFile: (root, filePath, options?) => invoke('cli:get', root, filePath, options),
  links: (root, filePath) => invoke('cli:links', root, filePath),
  backlinks: (root, filePath) => invoke('cli:backlinks', root, filePath),
  neighborhood: (root, filePath, depth) => invoke('cli:neighborhood', root, filePath, depth),
  orphans: (root) => invoke('cli:orphans', root),
  clusters: (root, shardId?) => invoke('cli:clusters', root, shardId),
  customClusters: (root, shardId?) => invoke('cli:custom-clusters', root, shardId),
  clusterDefinitions: (root, shardId?) => invoke('cli:clusters-list', root, shardId),
  addTopic: (root, def, shardId?) => invoke('cli:clusters-add', root, def, shardId),
  updateTopic: (root, name, def, shardId?) =>
    invoke('cli:clusters-update', root, name, def, shardId),
  removeTopic: (root, name, shardId?) => invoke('cli:clusters-remove', root, name, shardId),
  topicUnassigned: (root, shardId?) => invoke('cli:clusters-unassigned', root, shardId),
  onObsidianTopicsSynced: (callback) => {
    ipcRenderer.on('topics:obsidian-synced', (_event, data) => callback(data))
  },
  removeObsidianTopicsSyncedListener: () => {
    ipcRenderer.removeAllListeners('topics:obsidian-synced')
  },
  setConfigValue: (root, key, value) => invoke('cli:config-set', root, key, value),
  graphData: (root, level?, path?, shardId?) => invoke('cli:graph', root, level, path, shardId),
  schema: (root, path?) => invoke('cli:schema', root, path),
  collection: (root, folderPath, options?) => invoke('cli:collection', root, folderPath, options),
  config: (root) => invoke('cli:config', root),
  doctor: (root) => invoke('cli:doctor', root),
  info: (root, path?) => invoke('cli:info', root, path),
  init: (root) => invoke('cli:init', root),
  resetIndex: (root) => invoke('cli:reset-index', root),
  validateFormula: (root, formula, resultType) =>
    invoke('cli:modules-validate-formula', root, formula, resultType),
  runFormulaModule: (root, scope?) => invoke('cli:modules-run-formula', root, scope),
  listModules: (root) => invoke('cli:modules-list', root),
  validateRollup: (root, formula, resultType) =>
    invoke('cli:modules-validate-rollup', root, formula, resultType),

  // Named Shards
  listShards: (root) => invoke('cli:shards-list', root),
  getShard: (root, id) => invoke('cli:shards-get', root, id),
  addShard: (root, id, path, options?) => invoke('cli:shards-add', root, id, path, options),
  updateShard: (root, id, options) => invoke('cli:shards-update', root, id, options),
  removeShard: (root, id) => invoke('cli:shards-remove', root, id),
  retargetShards: (root, oldPrefix, newPrefix) =>
    invoke('cli:shards-retarget', root, oldPrefix, newPrefix),
  getActiveShardId: (collectionId) => invoke('store:get-active-shard-id', collectionId),
  setActiveShardId: (collectionId, shardId) =>
    invoke('store:set-active-shard-id', collectionId, shardId),
  onShardsInvalidated: (callback) => {
    ipcRenderer.on('shards:invalidated', (_event, data) => callback(data))
  },
  removeShardsInvalidatedListener: () => {
    ipcRenderer.removeAllListeners('shards:invalidated')
  },

  // Collection management
  listCollections: () => invoke('collections:list'),
  addCollection: () => invoke('collections:add'),
  createExampleCollection: () => invoke('collections:create-example'),
  removeCollection: (id) => invoke('collections:remove', id),
  setActiveCollection: (id) => invoke('collections:set-active', id),
  getActiveCollection: () => invoke('collections:get-active'),
  saveRecoveryDrafts: (collectionId, drafts) => invoke('drafts:save', collectionId, drafts),
  saveRecoveryDraftsSync: (collectionId, drafts) => {
    ipcRenderer.sendSync('drafts:save-sync', collectionId, drafts)
  },
  loadRecoveryDrafts: (collectionId) => invoke('drafts:load', collectionId),
  deleteRecoveryDrafts: (collectionId) => invoke('drafts:delete', collectionId),
  checkCollectionSkills: (collectionId) => invoke('skills:check-collection', collectionId),
  installCollectionSkills: (collectionId, targetId) =>
    invoke('skills:install-collection', collectionId, targetId),
  setCollectionSkillsDismissed: (collectionId, dismissed) =>
    invoke('skills:set-collection-dismissed', collectionId, dismissed),

  // File operations
  getStandaloneDocument: () => invoke('standalone:get-document'),
  saveStandaloneDocument: (expectedContent, content) =>
    invoke('standalone:save-document', expectedContent, content),
  revealStandaloneDocument: () => invoke('standalone:reveal-document'),
  openDroppedFile: async (file) => {
    // Resolve while the OS-backed DOM File is still in the preload boundary.
    // Electron returns an empty string for synthetic/non-disk File objects.
    const nativePath = webUtils.getPathForFile(file)
    if (!nativePath) throw new Error('The dropped file is not backed by a local filesystem path')
    return invoke('external:open-dropped-file', nativePath)
  },
  readExternalDocument: (id) => invoke('external:read-document', id),
  saveExternalDocument: (id, expectedContent, content) =>
    invoke('external:save-document', id, expectedContent, content),
  revealExternalFile: (id) => invoke('external:reveal-file', id),
  openExternalFile: (id) => invoke('external:open-file', id),
  releaseExternalFile: (id) => invoke('external:release-file', id),
  importDroppedFiles: async (files, collectionId, targetDirectory) => {
    // Resolve every path before the first await so the original drag payload,
    // rather than a renderer-supplied path string, is the source of authority.
    const nativePaths = files.map((file) => {
      const nativePath = webUtils.getPathForFile(file)
      if (!nativePath) {
        throw new Error(`The dropped file "${file.name}" is not backed by a local filesystem path`)
      }
      return nativePath
    })
    return invoke('external:import-dropped-files', nativePaths, collectionId, targetDirectory)
  },
  readFile: (absolutePath) => invoke('fs:read-file', absolutePath),
  writeFile: (absolutePath, content) => invoke('fs:write-file', absolutePath, content),
  writeFileIfUnchanged: (absolutePath, expectedContent, content) =>
    invoke('fs:write-file-if-unchanged', absolutePath, expectedContent, content),
  updateFrontmatter: (collectionId, relativePath, patch) =>
    invoke('fs:update-frontmatter', collectionId, relativePath, patch),
  createFile: (absolutePath, content) => invoke('fs:create-file', absolutePath, content),
  createDirectory: (absolutePath) => invoke('fs:create-directory', absolutePath),
  readBinary: (absolutePath) => invoke('fs:read-binary', absolutePath),
  createBinary: (absolutePath, base64Data) => invoke('fs:create-binary', absolutePath, base64Data),
  readImage: (absolutePath) => invoke('fs:read-image', absolutePath),
  editImage: (absolutePath, request) => invoke('fs:edit-image', absolutePath, request),
  cancelImageEdit: (requestId) => invoke('fs:cancel-image-edit', requestId),
  fileInfo: (absolutePath) => invoke('fs:file-info', absolutePath),
  copyFile: (sourcePath, destPath) => invoke('fs:copy-file', sourcePath, destPath),
  isWithinCollection: (absolutePath) => invoke('fs:is-within-collection', absolutePath),
  renameFile: (oldPath, newPath) => invoke('fs:rename-file', oldPath, newPath),
  deleteFile: (absolutePath) => invoke('fs:delete', absolutePath),

  // Asset scanning
  scanAssets: (collectionPath) => invoke('fs:scan-assets', collectionPath),
  fileThumbnail: (absolutePath, width, height) =>
    invoke('fs:file-thumbnail', absolutePath, width, height),
  externalLinkPreview: (url) => invoke('link-preview:external', url),
  localLinkPreview: (collectionPath, relativePath) =>
    invoke('link-preview:local', collectionPath, relativePath),

  // Get native file path from dropped File (Electron webUtils — runs in preload only)
  getPathForFile: (file: File) => webUtils.getPathForFile(file),

  // Shell operations
  showItemInFolder: (absolutePath) => invoke('shell:show-item-in-folder', absolutePath),
  openPath: (absolutePath) => invoke('shell:open-path', absolutePath),
  openExternalUrl: (url) => invoke('shell:open-external-url', url),

  // Clipboard operations
  writeToClipboard: (text) => invoke('clipboard:write-text', text),

  // Native simple dialogs
  showConfirmation: (options) => invoke('dialog:confirm', options),
  showMessage: (options) => invoke('dialog:message', options),

  // Single-file ingest
  ingestFile: (root, filePath, options?) => invoke('cli:ingest-file', root, filePath, options),

  // Favorites management
  listFavorites: () => invoke('favorites:list'),
  addFavorite: (collectionId, filePath) => invoke('favorites:add', collectionId, filePath),
  removeFavorite: (collectionId, filePath) => invoke('favorites:remove', collectionId, filePath),
  isFavorite: (collectionId, filePath) => invoke('favorites:is-favorite', collectionId, filePath),

  // Recents management
  listRecents: () => invoke('recents:list'),
  addRecent: (collectionId, filePath) => invoke('recents:add', collectionId, filePath),
  clearRecents: () => invoke('recents:clear'),

  // Saved table views
  listTableViews: (collectionId, folderPath) => invoke('tableviews:list', collectionId, folderPath),
  getDefaultTableColumns: (collectionId, folderPath) =>
    invoke('tableviews:get-default-columns', collectionId, folderPath),
  saveDefaultTableColumns: (collectionId, folderPath, columns) =>
    invoke('tableviews:save-default-columns', collectionId, folderPath, columns),
  saveTableView: (collectionId, folderPath, view) =>
    invoke('tableviews:save', collectionId, folderPath, view),
  updateTableView: (collectionId, folderPath, view) =>
    invoke('tableviews:update', collectionId, folderPath, view),
  deleteTableView: (collectionId, folderPath, viewId) =>
    invoke('tableviews:delete', collectionId, folderPath, viewId),
  setDefaultTableView: (collectionId, folderPath, viewId) =>
    invoke('tableviews:set-default', collectionId, folderPath, viewId),

  // Property type conversion / schema editing (phase 41)
  previewPropertyOp: (req) => invoke('schema:preview-property-op', req),
  applyPropertyOp: (opId, req) => invoke('schema:apply-property-op', opId, req),
  updateOverlayField: (collectionId, scope, key, patch) =>
    invoke('schema:update-overlay-field', collectionId, scope, key, patch),
  saveFormula: (collectionId, scope, key, formula, resultType) =>
    invoke('schema:save-formula', collectionId, scope, key, formula, resultType),
  removeFormula: (collectionId, scope, key) =>
    invoke('schema:remove-formula', collectionId, scope, key),
  saveLookupRollup: (collectionId, scope, key, definition, previousKey) =>
    invoke('schema:save-lookup-rollup', collectionId, scope, key, definition, previousKey),
  removeLookupRollup: (collectionId, scope, key) =>
    invoke('schema:remove-lookup-rollup', collectionId, scope, key),
  onComputedEditorFlushRequest: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, request: unknown): void => {
      callback(request as ComputedEditorFlushRequest)
    }
    ipcRenderer.on(COMPUTED_EDITOR_FLUSH_REQUEST_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(COMPUTED_EDITOR_FLUSH_REQUEST_CHANNEL, listener)
    }
  },
  respondComputedEditorFlush: (response) => {
    ipcRenderer.send(COMPUTED_EDITOR_FLUSH_RESPONSE_CHANNEL, response)
  },
  onComputedSchemaApplied: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, event: unknown): void => {
      callback(event as Parameters<typeof callback>[0])
    }
    ipcRenderer.on(COMPUTED_SCHEMA_APPLIED_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(COMPUTED_SCHEMA_APPLIED_CHANNEL, listener)
    }
  },
  getPropertyValueColors: (collectionId, scope) =>
    invoke('schema:get-value-colors', collectionId, scope),
  setPropertyValueColor: (collectionId, scope, field, value, selection) =>
    invoke('schema:set-value-color', collectionId, scope, field, value, selection),
  onPropertyOpProgress: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, data: unknown): void => {
      callback(data as Parameters<typeof callback>[0])
    }
    ipcRenderer.on('schema:property-op-progress', listener)
    return () => {
      ipcRenderer.removeListener('schema:property-op-progress', listener)
    }
  },

  // Window state persistence
  setSidebarWidth: (width) => invoke('store:set-sidebar-width', width),
  setMetadataPanelWidth: (width) => invoke('store:set-metadata-panel-width', width),
  getSidebarWidth: () => invoke('store:get-sidebar-width'),
  getMetadataPanelWidth: () => invoke('store:get-metadata-panel-width'),

  // Ingest cancellation
  cancelIngest: (root) => invoke('cli:cancel-ingest', root),

  // Temporary activity Markdown documents
  openTodayActivityLog: (collectionId) => invoke('activity-log:open-today', collectionId),
  readActivityLog: (collectionId, date) => invoke('activity-log:read', collectionId, date),
  onActivityLogChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, data: unknown): void => {
      callback(data as Parameters<typeof callback>[0])
    }
    ipcRenderer.on('activity-log:changed', listener)
    return () => ipcRenderer.removeListener('activity-log:changed', listener)
  },

  // Watcher management
  startWatcher: (root) => invoke('watcher:start', root),
  stopWatcher: () => invoke('watcher:stop'),
  getWatcherStatus: () => invoke('watcher:status'),
  onWatcherEvent: (callback) => {
    ipcRenderer.on('watcher:event', (_event, data) => callback(data))
  },
  removeWatcherEventListener: () => {
    ipcRenderer.removeAllListeners('watcher:event')
  },

  // Vault watcher (Tier-1 raw fs events; lifecycle is main-owned)
  getVaultWatcherStatus: () => invoke('vault-watcher:status'),
  onVaultFileEvents: (callback) => {
    ipcRenderer.on('vault:file-events', (_event, batch) => callback(batch))
  },
  removeVaultFileEventsListener: () => {
    ipcRenderer.removeAllListeners('vault:file-events')
  },
  onVaultWatcherStatus: (callback) => {
    ipcRenderer.on('vault:watcher-status', (_event, status) => callback(status))
  },
  removeVaultWatcherStatusListener: () => {
    ipcRenderer.removeAllListeners('vault:watcher-status')
  },

  // Native menu events
  onMenuOpenRecent: (callback) => {
    ipcRenderer.on('menu:open-recent', (_event, data) => callback(data))
  },
  removeMenuOpenRecentListener: () => {
    ipcRenderer.removeAllListeners('menu:open-recent')
  },
  onMenuCommand: (callback) => {
    ipcRenderer.on('menu:command', (_event, data) => callback(data))
  },
  removeMenuCommandListener: () => {
    ipcRenderer.removeAllListeners('menu:command')
  },
  setMenuContext: (context) => invoke('menu:set-context', context),

  // Export (phase 43) — native save dialog, outside collection bounds
  exportSave: (request) => invokeBinaryExport(request),
  exportPdf: (request) => invoke('export:pdf', request),
  pickPdfFiles: () => invoke('pdf:pick-files'),

  // CLI detection & installation
  detectCli: () => invoke('cli:detect'),
  installCli: () => invoke('cli:install'),
  onInstallProgress: (callback) => {
    ipcRenderer.on('cli:install-progress', (_event, data) => callback(data))
  },
  removeInstallProgressListener: () => {
    ipcRenderer.removeAllListeners('cli:install-progress')
  },
  checkLatestCliVersion: () => invoke('cli:check-latest-version'),

  // User-level config (~/.mdvdb/config)
  getUserConfig: () => invoke('settings:get-user-config'),
  setUserConfig: (key, value) => invoke('settings:set-user-config', key, value),
  deleteUserConfig: (key) => invoke('settings:delete-user-config', key),

  // Collection-level config (.markdownvdb/.config)
  getCollectionConfig: (root) => invoke('settings:get-collection-config', root),
  setCollectionConfig: (root, key, value) =>
    invoke('settings:set-collection-config', root, key, value),
  deleteCollectionConfig: (root, key) => invoke('settings:delete-collection-config', root, key),
  embeddingModels: (root, provider) => invoke('cli:embedding-models', root, provider),
  embeddingProbe: (root) => invoke('cli:embedding-probe', root),

  // Onboarding state
  getOnboardingComplete: () => invoke('store:get-onboarding-complete'),
  setOnboardingComplete: (value) => invoke('store:set-onboarding-complete', value),

  // Editor preferences
  getEditorFontSize: () => invoke('store:get-editor-font-size'),
  setEditorFontSize: (value) => invoke('store:set-editor-font-size', value),
  getAutoShowDiff: () => invoke('store:get-auto-show-diff'),
  setAutoShowDiff: (value) => invoke('store:set-auto-show-diff', value),
  getWatcherEnabled: (collectionId) => invoke('store:get-watcher-enabled', collectionId),
  setWatcherEnabled: (collectionId, enabled) =>
    invoke('store:set-watcher-enabled', collectionId, enabled),

  // Zoom
  getZoomLevel: () => invoke('store:get-zoom-level'),
  setZoomLevel: (value) => invoke('store:set-zoom-level', value),

  // Accent color
  getPrimaryColor: () => invoke('store:get-primary-color'),
  setPrimaryColor: (hex) => invoke('store:set-primary-color', hex),
  getCollectionColor: (collectionId) => invoke('store:get-collection-color', collectionId),
  setCollectionColor: (collectionId, hex) =>
    invoke('store:set-collection-color', collectionId, hex),

  // Theme
  getTheme: () => invoke('store:get-theme'),
  setTheme: (mode) => invoke('store:set-theme', mode),
  getCollectionTheme: (collectionId) => invoke('store:get-collection-theme', collectionId),
  setCollectionTheme: (collectionId, mode) =>
    invoke('store:set-collection-theme', collectionId, mode),

  // Window session persistence
  saveWindowSession: (session) => invoke('session:save', session),
  saveWindowSessionSync: (session) => {
    ipcRenderer.sendSync('session:save-sync', session)
  },
  getWindowSession: () => invoke('session:get'),

  // Multi-window management
  newWindow: (collectionId?, shardId?) => invoke('window:new', collectionId, shardId),

  // Dirty-close guard: main asks before really closing the window.
  // The ack is sent BEFORE the callback runs so main cancels its
  // hung-renderer fallback timer even while a confirm dialog blocks.
  onCloseRequest: (callback) => {
    ipcRenderer.on('app:close-request', () => {
      ipcRenderer.send('app:close-ack')
      callback()
    })
  },
  removeCloseRequestListener: () => {
    ipcRenderer.removeAllListeners('app:close-request')
  },
  confirmClose: () => invoke('app:confirm-close'),
  cancelClose: () => invoke('app:cancel-close'),

  // Cross-window tab transfer
  detachTab: (tabData) => invoke('tab:detach', tabData),
  onTabAttach: (callback) => {
    ipcRenderer.on('tab:attach', (_event, data) => callback(data))
  },
  removeTabAttachListener: () => {
    ipcRenderer.removeAllListeners('tab:attach')
  },
  takePendingTabTransfers: () => invoke('tab:take-pending'),

  // Cross-window file sync
  onFileSavedExternally: (callback) => {
    ipcRenderer.on('file:saved-externally', (_event, data) => callback(data))
  },
  removeFileSavedExternallyListener: () => {
    ipcRenderer.removeAllListeners('file:saved-externally')
  },
  onImageSavedExternally: (callback) => {
    ipcRenderer.on('image:saved-externally', (_event, data) => callback(data))
  },
  removeImageSavedExternallyListener: () => {
    ipcRenderer.removeAllListeners('image:saved-externally')
  },

  // Popup windows
  openPopup: (options) => invoke('popup:open', options),
  onPopupInit: (callback) => {
    ipcRenderer.on('popup:init', (_event, data) => callback(data))
  },
  removePopupInitListener: () => {
    ipcRenderer.removeAllListeners('popup:init')
  },
  updatePopupTitle: (title) => invoke('popup:title-update', title),
  setPopupAlwaysOnTop: (enabled) => invoke('popup:set-always-on-top', enabled),
  popBack: (tabData) => invoke('popup:pop-back', tabData),

  // Auto-updater
  checkForUpdates: () => invoke('updater:check'),
  downloadUpdate: () => invoke('updater:download'),
  installUpdate: () => invoke('updater:install'),
  getUpdateStatus: () => invoke('updater:status'),
  getAppVersion: () => invoke('updater:app-version'),
  onUpdateEvent: (callback) => {
    ipcRenderer.on('updater:event', (_event, data) => callback(data))
  },
  removeUpdateEventListener: () => {
    ipcRenderer.removeAllListeners('updater:event')
  },

  // Terminal (embedded PTY)
  terminalCreate: (opts) => invoke('terminal:create', opts),
  terminalWrite: (id, data) => invoke('terminal:write', { id, data }),
  terminalResize: (id, cols, rows) => invoke('terminal:resize', { id, cols, rows }),
  terminalDispose: (id) => invoke('terminal:dispose', { id }),
  terminalList: () => invoke('terminal:list'),
  terminalRebind: (id) => invoke('terminal:rebind', { id }),
  onTerminalData: (callback) => {
    // Wrap so listeners can be removed individually by returning a handle
    // that maps 1:1 to the Electron listener we register.
    const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown): void => {
      callback(payload as Parameters<typeof callback>[0])
    }
    terminalDataMap.set(callback, wrapped)
    ipcRenderer.on('terminal:data', wrapped)
    return callback
  },
  onTerminalExit: (callback) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown): void => {
      callback(payload as Parameters<typeof callback>[0])
    }
    terminalExitMap.set(callback, wrapped)
    ipcRenderer.on('terminal:exit', wrapped)
    return callback
  },
  onTerminalTitle: (callback) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown): void => {
      callback(payload as Parameters<typeof callback>[0])
    }
    terminalTitleMap.set(callback, wrapped)
    ipcRenderer.on('terminal:title', wrapped)
    return callback
  },
  removeTerminalDataListener: (handler) => {
    const wrapped = terminalDataMap.get(handler)
    if (wrapped) {
      ipcRenderer.off('terminal:data', wrapped)
      terminalDataMap.delete(handler)
    }
  },
  removeTerminalExitListener: (handler) => {
    const wrapped = terminalExitMap.get(handler)
    if (wrapped) {
      ipcRenderer.off('terminal:exit', wrapped)
      terminalExitMap.delete(handler)
    }
  },
  removeTerminalTitleListener: (handler) => {
    const wrapped = terminalTitleMap.get(handler)
    if (wrapped) {
      ipcRenderer.off('terminal:title', wrapped)
      terminalTitleMap.delete(handler)
    }
  },

  // Terminal settings
  getTerminalShellPath: () => invoke('store:get-terminal-shell-path'),
  setTerminalShellPath: (value) => invoke('store:set-terminal-shell-path', value),
  getTerminalShellArgs: () => invoke('store:get-terminal-shell-args'),
  setTerminalShellArgs: (value) => invoke('store:set-terminal-shell-args', value),
  getTerminalFontSize: () => invoke('store:get-terminal-font-size'),
  setTerminalFontSize: (value) => invoke('store:set-terminal-font-size', value),

  // Home directory (fallback cwd)
  getHomeDir: () => invoke('os:homedir')
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('Failed to expose APIs via contextBridge:', error)
  }
} else {
  window.electron = electronAPI
  window.api = api
}
