import type { RecoveryDraft, TabTransferData } from '../../preload/api'
import { workspace } from './workspace.svelte'
import { showConflict } from './conflict'

let lastSavedFingerprint = new Map<string, string>()
let saveChain = Promise.resolve()

export function collectRecoveryDrafts(collectionId: string): RecoveryDraft[] {
  const drafts: RecoveryDraft[] = []
  ;(workspace.paneOrder ?? []).forEach((paneId, paneIndex) => {
    const pane = workspace.panes[paneId]
    pane?.tabOrder.forEach((tabId, tabIndex) => {
      const tab = workspace.tabs[tabId]
      if (
        tab?.kind !== 'document' ||
        tab.origin !== 'collection' ||
        (!tab.isDirty && !tab.isUntitled)
      ) {
        return
      }
      drafts.push({
        id: tab.id,
        collectionId,
        filePath: tab.filePath,
        title: tab.title,
        isUntitled: tab.isUntitled,
        content: tab.content ?? '',
        savedContent: tab.savedContent,
        editorMode: tab.editorMode,
        paneIndex,
        tabIndex,
        updatedAt: Date.now()
      })
    })
  })
  return drafts
}

function fingerprint(drafts: RecoveryDraft[]): string {
  return JSON.stringify(drafts.map(({ updatedAt: _updatedAt, ...draft }) => draft))
}

/** Persist the complete dirty-document set before any destructive workspace reset. */
export function persistRecoveryDrafts(collectionId: string, force = false): Promise<void> {
  const drafts = collectRecoveryDrafts(collectionId)
  const nextFingerprint = fingerprint(drafts)
  if (!force && lastSavedFingerprint.get(collectionId) === nextFingerprint) return saveChain
  lastSavedFingerprint.set(collectionId, nextFingerprint)
  saveChain = saveChain.then(() =>
    window.api.saveRecoveryDrafts
      ? window.api.saveRecoveryDrafts(collectionId, drafts)
      : Promise.resolve()
  )
  return saveChain
}

/** Best-effort periodic persistence; failures are retried by the next tick/switch. */
export function persistRecoveryDraftsInBackground(collectionId: string): void {
  void persistRecoveryDrafts(collectionId).catch(() => {
    lastSavedFingerprint.delete(collectionId)
  })
}

export async function restoreRecoveryDrafts(
  collectionId: string,
  collectionPath: string,
  isCurrent: () => boolean = () => true
): Promise<void> {
  const drafts = await window.api.loadRecoveryDrafts(collectionId)
  if (!isCurrent()) return
  drafts.sort((a, b) => a.paneIndex - b.paneIndex || a.tabIndex - b.tabIndex)
  const restoredPaths = new Set<string>()

  for (const draft of drafts) {
    if (!isCurrent()) return
    let diskContent: string | null = null
    let diskChanged = false
    if (!draft.isUntitled) {
      try {
        diskContent = await window.api.readFile(`${collectionPath}/${draft.filePath}`)
        diskChanged = diskContent !== (draft.savedContent ?? '')
      } catch {
        diskChanged = true
      }
    }
    if (!isCurrent()) return

    const paneId = workspace.paneOrder[draft.paneIndex] ?? workspace.paneOrder[0]
    const transfer: TabTransferData = {
      kind: 'document',
      filePath: draft.filePath,
      editorMode: draft.editorMode,
      isDirty: true,
      isUntitled: draft.isUntitled,
      content: draft.content,
      savedContent: draft.savedContent,
      allowDuplicate: restoredPaths.has(draft.filePath)
    }
    const existing = !draft.isUntitled
      ? Object.values(workspace.tabs).find(
          (tab) =>
            tab.kind === 'document' &&
            tab.origin === 'collection' &&
            tab.filePath === draft.filePath &&
            !tab.isDirty &&
            !restoredPaths.has(draft.filePath)
        )
      : undefined
    if (existing?.kind === 'document') {
      existing.content = draft.content
      existing.savedContent = draft.savedContent
      existing.editorMode = draft.editorMode as typeof existing.editorMode
      existing.isDirty = true
    } else {
      workspace.attachTab(transfer, paneId)
    }
    restoredPaths.add(draft.filePath)
    if (diskChanged && !draft.isUntitled) {
      showConflict(draft.filePath, {
        kind: diskContent === null ? 'deleted' : 'modified',
        diskContent,
        diskMtimeMs: null,
        detectedAt: Date.now()
      })
    }
  }
}

export function resetRecoveryFingerprint(collectionId?: string): void {
  if (collectionId) lastSavedFingerprint.delete(collectionId)
  else lastSavedFingerprint = new Map()
}
