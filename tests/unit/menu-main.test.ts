import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  focusedWindow: null as unknown,
  buildFromTemplate: vi.fn(() => ({ built: true })),
  setApplicationMenu: vi.fn(),
  buildTemplate: vi.fn(() => []),
  getMenuState: vi.fn((graph: unknown) => ({ graph })),
  initStore: vi.fn(() => ({ set: vi.fn() })),
  setAboutPanelOptions: vi.fn(),
  showAboutPanel: vi.fn()
}))

const defaultGraphContext = vi.hoisted(() => ({
  active: false,
  ready: false,
  labelsVisible: true,
  linesVisible: true,
  shapesVisible: true,
  shapesAvailable: false,
  unconnectedHighlighted: false,
  unconnectedCount: 0,
  hasSelection: false,
  presentationState: 'idle' as const,
  exportingScreenshot: false,
  level: 'document' as const,
  coloringMode: 'cluster' as const,
  topicsAvailable: false
}))

vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: mocks.buildFromTemplate,
    setApplicationMenu: mocks.setApplicationMenu
  },
  BrowserWindow: {
    getFocusedWindow: () => mocks.focusedWindow
  },
  app: {
    name: 'Tesseract',
    getVersion: () => '1.0.0',
    setAboutPanelOptions: mocks.setAboutPanelOptions,
    showAboutPanel: mocks.showAboutPanel
  },
  shell: { openExternal: vi.fn() }
}))

vi.mock('../../src/main/store', () => ({ initStore: mocks.initStore }))
vi.mock('../../src/main/menu-state', () => ({
  DEFAULT_GRAPH_MENU_CONTEXT: defaultGraphContext,
  getMenuState: mocks.getMenuState
}))
vi.mock('../../src/main/menu-template', () => ({
  buildTemplate: mocks.buildTemplate
}))
vi.mock('../../src/main/updater', () => ({
  getAppUpdater: () => ({ checkForUpdates: vi.fn() })
}))

import { buildAppMenu, clearWindowMenuContext, updateWindowMenuContext } from '../../src/main/menu'

function windowStub(webContentsId: number) {
  return {
    isDestroyed: () => false,
    webContents: { id: webContentsId, send: vi.fn() }
  }
}

describe('native menu window routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.focusedWindow = null
  })

  it('uses a focused graph popup only for graph-local commands and state', async () => {
    const primary = windowStub(11)
    const popup = windowStub(22)
    const windowManager = {
      isPopup: (webContentsId: number) => webContentsId === 22,
      isStandalone: () => false,
      getPopupKind: (webContentsId: number) => (webContentsId === 22 ? 'graph' : undefined),
      getPrimaryWindowId: () => 101,
      getWindow: (windowId: number) => (windowId === 101 ? primary : undefined),
      getWindowCollectionId: () => 'col-1',
      getAllWindows: () => [primary, popup],
      createWindow: vi.fn(),
      broadcastToAll: vi.fn()
    }

    mocks.focusedWindow = primary
    buildAppMenu(windowManager as never)
    updateWindowMenuContext(11, { active: false })
    await Promise.resolve()

    mocks.focusedWindow = popup
    updateWindowMenuContext(22, { active: true, ready: true })
    await Promise.resolve()

    const latestState = mocks.buildTemplate.mock.calls.at(-1)?.[0] as {
      graph: typeof defaultGraphContext
    }
    expect(latestState.graph).toMatchObject({ active: true, ready: true })

    const actions = mocks.buildTemplate.mock.calls.at(-1)?.[1] as {
      sendCommand: (id: string) => void
    }
    actions.sendCommand('graph.screenshot')
    expect(popup.webContents.send).toHaveBeenCalledWith('menu:command', {
      id: 'graph.screenshot',
      payload: undefined
    })

    actions.sendCommand('file.save')
    actions.sendCommand('graph.open')
    expect(primary.webContents.send).toHaveBeenCalledWith('menu:command', {
      id: 'file.save',
      payload: undefined
    })
    expect(primary.webContents.send).toHaveBeenCalledWith('menu:command', {
      id: 'graph.open',
      payload: undefined
    })

    clearWindowMenuContext(22)
  })

  it('routes document shortcuts to a focused document popup', () => {
    const primary = windowStub(11)
    const popup = windowStub(22)
    const windowManager = {
      isPopup: (webContentsId: number) => webContentsId === 22,
      isStandalone: () => false,
      getPopupKind: (webContentsId: number) =>
        webContentsId === 22 ? ('document' as const) : undefined,
      getPrimaryWindowId: () => 101,
      getWindow: (windowId: number) => (windowId === 101 ? primary : undefined),
      getWindowCollectionId: () => 'col-1',
      getAllWindows: () => [primary, popup],
      createWindow: vi.fn(),
      broadcastToAll: vi.fn()
    }

    mocks.focusedWindow = popup
    buildAppMenu(windowManager as never)
    const actions = mocks.buildTemplate.mock.calls.at(-1)?.[1] as {
      sendCommand: (id: string) => void
    }

    for (const id of [
      'edit.find',
      'file.save',
      'view.toggle-editor-mode',
      'format.bold',
      'structure.toc'
    ]) {
      actions.sendCommand(id)
      expect(popup.webContents.send).toHaveBeenCalledWith('menu:command', {
        id,
        payload: undefined
      })
    }

    actions.sendCommand('graph.open')
    expect(primary.webContents.send).toHaveBeenCalledWith('menu:command', {
      id: 'graph.open',
      payload: undefined
    })
  })

  it('routes only document-safe commands to a focused standalone editor', () => {
    const primary = windowStub(11)
    const standalone = windowStub(33)
    const windowManager = {
      isPopup: (webContentsId: number) => webContentsId === 33,
      isStandalone: (webContentsId: number) => webContentsId === 33,
      getPrimaryWindowId: () => 101,
      getWindow: (windowId: number) => (windowId === 101 ? primary : undefined),
      getWindowCollectionId: () => 'col-1',
      getAllWindows: () => [primary, standalone],
      createWindow: vi.fn(),
      openCollectionDocument: vi.fn(),
      broadcastToAll: vi.fn()
    }

    mocks.focusedWindow = standalone
    buildAppMenu(windowManager as never)
    const actions = mocks.buildTemplate.mock.calls.at(-1)?.[1] as {
      sendCommand: (id: string) => void
      openRecent: (payload: { collectionId: string; filePath: string }) => void
    }

    for (const id of [
      'edit.find',
      'file.save',
      'file.reveal-current',
      'view.toggle-editor-mode',
      'view.zoom-in',
      'view.zoom-out',
      'view.zoom-reset',
      'format.bold',
      'structure.toc'
    ]) {
      actions.sendCommand(id)
    }

    for (const id of ['file.save-copy', 'edit.search', 'file.new-note', 'graph.open']) {
      actions.sendCommand(id)
    }
    actions.openRecent({ collectionId: 'col-1', filePath: 'notes/recent.md' })

    for (const id of [
      'edit.find',
      'file.save',
      'file.reveal-current',
      'view.toggle-editor-mode',
      'view.zoom-in',
      'view.zoom-out',
      'view.zoom-reset',
      'format.bold',
      'structure.toc'
    ]) {
      expect(standalone.webContents.send).toHaveBeenCalledWith('menu:command', {
        id,
        payload: undefined
      })
    }
    expect(standalone.webContents.send).toHaveBeenCalledTimes(9)

    for (const id of ['file.save-copy', 'edit.search', 'file.new-note', 'graph.open']) {
      expect(primary.webContents.send).toHaveBeenCalledWith('menu:command', {
        id,
        payload: undefined
      })
    }
    expect(primary.webContents.send).toHaveBeenCalledWith('menu:open-recent', {
      collectionId: 'col-1',
      filePath: 'notes/recent.md'
    })
  })

  it('does not trust graph context reported by a standalone renderer', async () => {
    const primary = windowStub(11)
    const standalone = windowStub(33)
    const windowManager = {
      isPopup: (webContentsId: number) => webContentsId === 33,
      isStandalone: (webContentsId: number) => webContentsId === 33,
      getPrimaryWindowId: () => 101,
      getWindow: (windowId: number) => (windowId === 101 ? primary : undefined),
      getWindowCollectionId: () => 'col-1',
      getAllWindows: () => [primary, standalone],
      createWindow: vi.fn(),
      openCollectionDocument: vi.fn(),
      broadcastToAll: vi.fn()
    }

    mocks.focusedWindow = standalone
    buildAppMenu(windowManager as never)
    updateWindowMenuContext(33, { active: true, ready: true })
    await Promise.resolve()

    const latestState = mocks.buildTemplate.mock.calls.at(-1)?.[0] as {
      graph: typeof defaultGraphContext
    }
    expect(latestState.graph).toEqual(defaultGraphContext)

    const actions = mocks.buildTemplate.mock.calls.at(-1)?.[1] as {
      sendCommand: (id: string) => void
    }
    actions.sendCommand('graph.screenshot')
    expect(primary.webContents.send).toHaveBeenCalledWith('menu:command', {
      id: 'graph.screenshot',
      payload: undefined
    })
    expect(standalone.webContents.send).not.toHaveBeenCalled()

    clearWindowMenuContext(33)
  })

  it('opens a recent collection document in a full window when only standalone is open', () => {
    const standalone = windowStub(33)
    const openCollectionDocument = vi.fn()
    const windowManager = {
      isPopup: (webContentsId: number) => webContentsId === 33,
      isStandalone: (webContentsId: number) => webContentsId === 33,
      getPrimaryWindowId: () => null,
      getWindow: () => undefined,
      getWindowCollectionId: () => undefined,
      getAllWindows: () => [standalone],
      createWindow: vi.fn(),
      openCollectionDocument,
      broadcastToAll: vi.fn()
    }

    mocks.focusedWindow = standalone
    buildAppMenu(windowManager as never)
    const actions = mocks.buildTemplate.mock.calls.at(-1)?.[1] as {
      openRecent: (payload: { collectionId: string; filePath: string }) => void
      sendCommand: (id: string) => void
    }
    actions.sendCommand('file.save-copy')
    actions.openRecent({ collectionId: 'col-1', filePath: 'notes/recent.md' })

    expect(openCollectionDocument).toHaveBeenCalledWith('col-1', 'notes/recent.md')
    expect(standalone.webContents.send).not.toHaveBeenCalled()
  })

  it('shows complete creator, company, app, and mdvdb details in the native About panel', () => {
    const primary = windowStub(11)
    const windowManager = {
      isPopup: () => false,
      isStandalone: () => false,
      getPrimaryWindowId: () => 101,
      getWindow: () => primary,
      getWindowCollectionId: () => 'col-1',
      getAllWindows: () => [primary],
      createWindow: vi.fn(),
      broadcastToAll: vi.fn()
    }

    buildAppMenu(windowManager as never)
    const actions = mocks.buildTemplate.mock.calls.at(-1)?.[1] as { showAbout: () => void }
    actions.showAbout()

    expect(mocks.setAboutPanelOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        applicationName: 'Tesseract',
        applicationVersion: '1.0.0',
        copyright: expect.stringContaining('Industrial Code & Magic GmbH'),
        authors: ['Marcel "geckse" Claus-Ahrens'],
        website: 'https://github.com/geckse/tesseract-md-app',
        credits: expect.stringMatching(
          /Marcel "geckse" Claus-Ahrens[\s\S]*Industrial Code & Magic GmbH[\s\S]*tesseract-md-app[\s\S]*markdown-vdb/
        )
      })
    )
    expect(mocks.showAboutPanel).toHaveBeenCalledOnce()
  })
})
