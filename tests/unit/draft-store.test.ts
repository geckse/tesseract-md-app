import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { RecoveryDraft } from '../../src/preload/api'

let userData: string

vi.mock('electron', () => ({
  app: { getPath: () => userData }
}))

import {
  deleteRecoveryDrafts,
  loadRecoveryDrafts,
  RECOVERY_DRAFT_RETENTION_MS,
  saveRecoveryDrafts
} from '../../src/main/draft-store'

function draft(id: string, content: string): RecoveryDraft {
  return {
    id,
    collectionId: 'collection-a',
    filePath: 'notes/a.md',
    title: 'a.md',
    isUntitled: false,
    content,
    savedContent: 'base',
    editorMode: 'wysiwyg',
    paneIndex: 0,
    tabIndex: 0,
    updatedAt: Date.now()
  }
}

describe('recovery draft store', () => {
  beforeEach(async () => {
    userData = await fs.mkdtemp(join(tmpdir(), 'tesseract-drafts-'))
  })

  afterEach(async () => {
    await fs.rm(userData, { recursive: true, force: true })
  })

  it('round-trips independent dirty copies outside the collection', async () => {
    const drafts = [draft('one', 'first edit'), draft('two', 'second edit')]
    await saveRecoveryDrafts('collection-a', drafts)

    expect(await loadRecoveryDrafts('collection-a')).toEqual(drafts)
    expect(await fs.readdir(join(userData, 'recovery-drafts'))).toHaveLength(1)
  })

  it('removes the snapshot when every draft is clean or explicitly deleted', async () => {
    await saveRecoveryDrafts('collection-a', [draft('one', 'edit')])
    await saveRecoveryDrafts('collection-a', [])
    expect(await loadRecoveryDrafts('collection-a')).toEqual([])

    await saveRecoveryDrafts('collection-a', [draft('two', 'edit')])
    await deleteRecoveryDrafts('collection-a')
    expect(await loadRecoveryDrafts('collection-a')).toEqual([])
  })

  it('expires drafts after 30 days and removes the empty snapshot', async () => {
    const now = Date.now()
    const expired = draft('old', 'old edit')
    expired.updatedAt = now - RECOVERY_DRAFT_RETENTION_MS - 1
    const current = draft('current', 'current edit')
    current.updatedAt = now - RECOVERY_DRAFT_RETENTION_MS + 60_000

    await saveRecoveryDrafts('collection-a', [expired, current])
    expect(await loadRecoveryDrafts('collection-a')).toEqual([current])

    current.updatedAt = now - RECOVERY_DRAFT_RETENTION_MS - 1
    await saveRecoveryDrafts('collection-a', [current])
    expect(await loadRecoveryDrafts('collection-a')).toEqual([])
  })
})
