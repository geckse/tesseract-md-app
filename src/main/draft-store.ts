import { app } from 'electron'
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  promises as fs,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { atomicWriteFile } from './atomic-write'
import type { RecoveryDraft } from '../preload/api'

export const RECOVERY_DRAFT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

function retainUnexpired(drafts: RecoveryDraft[], now = Date.now()): RecoveryDraft[] {
  const cutoff = now - RECOVERY_DRAFT_RETENTION_MS
  return drafts.filter((draft) => Number.isFinite(draft.updatedAt) && draft.updatedAt >= cutoff)
}

function draftsDirectory(): string {
  return join(app.getPath('userData'), 'recovery-drafts')
}

function draftPath(collectionId: string): string {
  const key = Buffer.from(collectionId, 'utf8').toString('base64url')
  return join(draftsDirectory(), `${key}.json`)
}

export async function saveRecoveryDrafts(
  collectionId: string,
  drafts: RecoveryDraft[]
): Promise<void> {
  drafts = retainUnexpired(drafts)
  const directory = draftsDirectory()
  await fs.mkdir(directory, { recursive: true, mode: 0o700 })
  const path = draftPath(collectionId)
  if (drafts.length === 0) {
    await fs.rm(path, { force: true })
    return
  }
  await atomicWriteFile(path, JSON.stringify({ version: 1, collectionId, drafts }, null, 2), {
    allowedRoot: directory
  })
}

export async function loadRecoveryDrafts(collectionId: string): Promise<RecoveryDraft[]> {
  try {
    const raw = await fs.readFile(draftPath(collectionId), 'utf8')
    const parsed = JSON.parse(raw) as {
      version?: unknown
      collectionId?: unknown
      drafts?: unknown
    }
    if (
      parsed.version !== 1 ||
      parsed.collectionId !== collectionId ||
      !Array.isArray(parsed.drafts)
    ) {
      return []
    }
    const drafts = retainUnexpired(parsed.drafts as RecoveryDraft[])
    if (drafts.length !== parsed.drafts.length) {
      await saveRecoveryDrafts(collectionId, drafts)
    }
    return drafts
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export async function deleteRecoveryDrafts(collectionId: string): Promise<void> {
  await fs.rm(draftPath(collectionId), { force: true })
}

/** Synchronous teardown path used from renderer beforeunload via sendSync. */
export function saveRecoveryDraftsSync(collectionId: string, drafts: RecoveryDraft[]): void {
  drafts = retainUnexpired(drafts)
  const directory = draftsDirectory()
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const path = draftPath(collectionId)
  if (drafts.length === 0) {
    rmSync(path, { force: true })
    return
  }
  const temporary = join(directory, `.${process.pid}.${randomUUID()}.draft.tmp`)
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    writeFileSync(fd, JSON.stringify({ version: 1, collectionId, drafts }, null, 2), 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(temporary, path)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}
