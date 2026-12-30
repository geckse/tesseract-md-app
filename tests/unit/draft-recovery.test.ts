import { beforeEach, describe, expect, it, vi } from 'vitest'
import { workspace } from '@renderer/stores/workspace.svelte'
import { collectRecoveryDrafts, restoreRecoveryDrafts } from '@renderer/stores/draft-recovery'
import { get } from 'svelte/store'
import { conflicts } from '@renderer/stores/conflict'
import type { RecoveryDraft } from '../../src/preload/api'

function recoveryDraft(overrides: Partial<RecoveryDraft> = {}): RecoveryDraft {
  return {
    id: 'draft-1',
    collectionId: 'collection-a',
    filePath: 'notes/a.md',
    title: 'a.md',
    isUntitled: false,
    content: 'my edit',
    savedContent: 'base',
    editorMode: 'wysiwyg',
    paneIndex: 0,
    tabIndex: 0,
    updatedAt: 123,
    ...overrides
  }
}

describe('renderer recovery drafts', () => {
  beforeEach(() => {
    workspace.reset()
    conflicts.set({})
    window.api = {
      loadRecoveryDrafts: vi.fn().mockResolvedValue([]),
      readFile: vi.fn().mockResolvedValue('base'),
      saveWindowSession: vi.fn().mockResolvedValue(undefined)
    } as never
  })

  it('collects dirty documents and untitled notes but skips clean documents', () => {
    const paneId = workspace.paneOrder[0]
    const dirtyId = workspace.openFile('notes/dirty.md', paneId)
    const dirty = workspace.tabs[dirtyId]
    if (dirty.kind !== 'document') throw new Error('expected document')
    dirty.content = 'edited'
    dirty.savedContent = 'base'
    dirty.isDirty = true

    const untitledId = workspace.createUntitledTab(paneId)
    const untitled = workspace.tabs[untitledId]
    if (untitled.kind !== 'document') throw new Error('expected document')
    untitled.content = 'new note'

    workspace.openFile('notes/clean.md', paneId)
    const drafts = collectRecoveryDrafts('collection-a')
    expect(drafts.map((item) => item.content)).toEqual(['edited', 'new note'])
  })

  it('restores dirty content and raises a conflict when disk changed', async () => {
    vi.mocked(window.api.loadRecoveryDrafts).mockResolvedValue([recoveryDraft()])
    vi.mocked(window.api.readFile).mockResolvedValue('changed on disk')

    await restoreRecoveryDrafts('collection-a', '/vault')

    const restored = Object.values(workspace.tabs).find(
      (tab) => tab.kind === 'document' && tab.filePath === 'notes/a.md'
    )
    expect(restored).toMatchObject({ content: 'my edit', savedContent: 'base', isDirty: true })
    expect(get(conflicts)['notes/a.md']).toMatchObject({
      kind: 'modified',
      diskContent: 'changed on disk'
    })
  })

  it('restores multiple dirty copies of the same path independently', async () => {
    vi.mocked(window.api.loadRecoveryDrafts).mockResolvedValue([
      recoveryDraft({ id: 'one', content: 'one' }),
      recoveryDraft({ id: 'two', content: 'two', tabIndex: 1 })
    ])

    await restoreRecoveryDrafts('collection-a', '/vault')
    const copies = Object.values(workspace.tabs).filter(
      (tab) => tab.kind === 'document' && tab.filePath === 'notes/a.md'
    )
    expect(copies).toHaveLength(2)
  })
})
