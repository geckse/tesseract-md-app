import { Extension, type Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export interface DocumentSearchMatch {
  from: number
  to: number
}

export interface DocumentSearchSnapshot {
  query: string
  matches: DocumentSearchMatch[]
  activeIndex: number
}

export interface DocumentReplaceAllResult {
  replaced: number
  limited: boolean
}

interface DocumentSearchPluginState extends DocumentSearchSnapshot {
  decorations: DecorationSet
}

interface SearchSegment {
  from: number
  to: number
  text: string
}

interface SearchMeta {
  state: DocumentSearchSnapshot
}

const EMPTY_SNAPSHOT: DocumentSearchSnapshot = {
  query: '',
  matches: [],
  activeIndex: -1
}

/** Keep pathological one-character searches from creating an enormous DOM. */
export const MAX_DOCUMENT_SEARCH_DECORATIONS = 2_000
/** Avoid pathological transactions with thousands of individual replace steps. */
export const MAX_DOCUMENT_REPLACE_ALL_MATCHES = 5_000

export const documentSearchPluginKey = new PluginKey<DocumentSearchPluginState>('documentSearch')

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Collect contiguous text runs. Adjacent text nodes with different marks remain
 * searchable as one phrase, while block and inline-atom boundaries stay separate.
 */
function searchableSegments(doc: ProseMirrorNode): SearchSegment[] {
  const segments: SearchSegment[] = []

  doc.descendants((node, position) => {
    if (!node.isText || !node.text) return

    const previous = segments.at(-1)
    if (previous && previous.to === position) {
      previous.text += node.text
      previous.to += node.nodeSize
      return
    }

    segments.push({ from: position, to: position + node.nodeSize, text: node.text })
  })

  return segments
}

/** Find literal, case-insensitive occurrences in editable ProseMirror text. */
export function findDocumentMatches(doc: ProseMirrorNode, query: string): DocumentSearchMatch[] {
  if (query.length === 0) return []

  let pattern: RegExp
  try {
    pattern = new RegExp(escapeRegExp(query), 'giu')
  } catch {
    pattern = new RegExp(escapeRegExp(query), 'gi')
  }

  const matches: DocumentSearchMatch[] = []
  for (const segment of searchableSegments(doc)) {
    pattern.lastIndex = 0
    for (let match = pattern.exec(segment.text); match; match = pattern.exec(segment.text)) {
      matches.push({
        from: segment.from + match.index,
        to: segment.from + match.index + match[0].length
      })
    }
  }
  return matches
}

function activeIndexFromAnchor(matches: DocumentSearchMatch[], anchor: number): number {
  if (matches.length === 0) return -1
  const index = matches.findIndex(
    (match) => (match.from <= anchor && match.to > anchor) || match.from >= anchor
  )
  return index === -1 ? 0 : index
}

function snapshotFor(doc: ProseMirrorNode, query: string, anchor: number): DocumentSearchSnapshot {
  const matches = findDocumentMatches(doc, query)
  return {
    query,
    matches,
    activeIndex: activeIndexFromAnchor(matches, anchor)
  }
}

function decorationsFor(doc: ProseMirrorNode, snapshot: DocumentSearchSnapshot): DecorationSet {
  const decoratedMatches = snapshot.matches
    .slice(0, MAX_DOCUMENT_SEARCH_DECORATIONS)
    .map((match, index) => ({ match, index }))
  if (snapshot.activeIndex >= MAX_DOCUMENT_SEARCH_DECORATIONS) {
    const active = snapshot.matches[snapshot.activeIndex]
    if (active) decoratedMatches.push({ match: active, index: snapshot.activeIndex })
  }

  return DecorationSet.create(
    doc,
    decoratedMatches.map(({ match, index }) =>
      Decoration.inline(match.from, match.to, {
        class:
          index === snapshot.activeIndex
            ? 'document-search-match document-search-match-active'
            : 'document-search-match'
      })
    )
  )
}

function pluginStateFor(
  doc: ProseMirrorNode,
  snapshot: DocumentSearchSnapshot
): DocumentSearchPluginState {
  return { ...snapshot, decorations: decorationsFor(doc, snapshot) }
}

function publicSnapshot(state: DocumentSearchPluginState | undefined): DocumentSearchSnapshot {
  if (!state) return { ...EMPTY_SNAPSHOT }
  return {
    query: state.query,
    matches: state.matches,
    activeIndex: state.activeIndex
  }
}

function selectActiveMatch(
  transaction: Transaction,
  snapshot: DocumentSearchSnapshot
): Transaction {
  const match = snapshot.matches[snapshot.activeIndex]
  if (!match) return transaction
  return transaction
    .setSelection(TextSelection.create(transaction.doc, match.from, match.to))
    .scrollIntoView()
}

function commonMarksForRange(
  doc: ProseMirrorNode,
  from: number,
  to: number
): readonly import('@tiptap/pm/model').Mark[] {
  let common: readonly import('@tiptap/pm/model').Mark[] | null = null

  doc.nodesBetween(from, to, (node, position) => {
    if (!node.isText || position >= to || position + node.nodeSize <= from) return
    common =
      common === null
        ? node.marks
        : common.filter((mark) => node.marks.some((candidate) => candidate.eq(mark)))
  })

  return common ?? []
}

function replaceMatch(
  transaction: Transaction,
  match: DocumentSearchMatch,
  replacement: string
): Transaction {
  if (replacement.length === 0) return transaction.delete(match.from, match.to)
  const marks = commonMarksForRange(transaction.doc, match.from, match.to)
  return transaction.replaceWith(
    match.from,
    match.to,
    transaction.doc.type.schema.text(replacement, marks)
  )
}

function dispatchSnapshot(
  editor: Editor,
  snapshot: DocumentSearchSnapshot,
  selectMatch = true
): DocumentSearchSnapshot {
  if (editor.isDestroyed) return { query: snapshot.query, matches: [], activeIndex: -1 }
  let transaction = editor.state.tr.setMeta(documentSearchPluginKey, {
    state: snapshot
  } satisfies SearchMeta)
  if (selectMatch) transaction = selectActiveMatch(transaction, snapshot)
  editor.view.dispatch(transaction)
  return snapshot
}

export function getDocumentSearchSnapshot(editor: Editor): DocumentSearchSnapshot {
  if (editor.isDestroyed) return { ...EMPTY_SNAPSHOT }
  return publicSnapshot(documentSearchPluginKey.getState(editor.state))
}

/** Return a short, single-block selection suitable for pre-filling Find. */
export function selectedDocumentSearchQuery(editor: Editor, maxLength = 100): string {
  if (editor.isDestroyed) return ''
  const { from, to, empty } = editor.state.selection
  if (empty) return ''

  const selected = editor.state.doc.textBetween(from, to, '\n').trim()
  if (selected.length === 0 || selected.length > maxLength || selected.includes('\n')) return ''
  return selected
}

export function setDocumentSearchQuery(
  editor: Editor,
  query: string,
  anchor?: number
): DocumentSearchSnapshot {
  if (editor.isDestroyed) return { query, matches: [], activeIndex: -1 }
  return dispatchSnapshot(
    editor,
    snapshotFor(editor.state.doc, query, anchor ?? editor.state.selection.from)
  )
}

export function moveToDocumentSearchMatch(
  editor: Editor,
  direction: 1 | -1
): DocumentSearchSnapshot {
  if (editor.isDestroyed) return { ...EMPTY_SNAPSHOT }
  const current = getDocumentSearchSnapshot(editor)
  if (current.matches.length === 0) return current

  const activeIndex =
    (current.activeIndex + direction + current.matches.length) % current.matches.length
  return dispatchSnapshot(editor, { ...current, activeIndex })
}

export function clearDocumentSearch(editor: Editor): void {
  if (editor.isDestroyed) return
  const current = documentSearchPluginKey.getState(editor.state)
  if (!current || (current.query.length === 0 && current.matches.length === 0)) return
  dispatchSnapshot(editor, { ...EMPTY_SNAPSHOT }, false)
}

export function replaceCurrentDocumentSearchMatch(editor: Editor, replacement: string): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const current = getDocumentSearchSnapshot(editor)
  const match = current.matches[current.activeIndex]
  if (!match) return false

  let transaction = replaceMatch(editor.state.tr, match, replacement)
  const next = snapshotFor(transaction.doc, current.query, match.from + replacement.length)
  transaction = transaction.setMeta(documentSearchPluginKey, {
    state: next
  } satisfies SearchMeta)
  transaction = selectActiveMatch(transaction, next)
  editor.view.dispatch(transaction)
  return true
}

export function replaceAllDocumentSearchMatches(
  editor: Editor,
  replacement: string
): DocumentReplaceAllResult {
  if (editor.isDestroyed || !editor.isEditable) return { replaced: 0, limited: false }
  const current = getDocumentSearchSnapshot(editor)
  if (current.matches.length === 0) return { replaced: 0, limited: false }
  if (current.matches.length > MAX_DOCUMENT_REPLACE_ALL_MATCHES) {
    return { replaced: 0, limited: true }
  }

  let transaction = editor.state.tr
  for (let index = current.matches.length - 1; index >= 0; index -= 1) {
    const match = current.matches[index]
    transaction = replaceMatch(transaction, match, replacement)
  }

  const active = current.matches[current.activeIndex]
  const anchor = transaction.mapping.map(active?.from ?? editor.state.selection.from, -1)
  const next = snapshotFor(transaction.doc, current.query, anchor)
  transaction = transaction.setMeta(documentSearchPluginKey, {
    state: next
  } satisfies SearchMeta)
  transaction = selectActiveMatch(transaction, next)
  editor.view.dispatch(transaction)
  return { replaced: current.matches.length, limited: false }
}

/** TipTap decorations and state for fast, document-local literal search. */
export const DocumentSearchExtension = Extension.create({
  name: 'documentSearch',

  addProseMirrorPlugins() {
    return [
      new Plugin<DocumentSearchPluginState>({
        key: documentSearchPluginKey,
        state: {
          init: (_, state) => pluginStateFor(state.doc, EMPTY_SNAPSHOT),
          apply: (transaction, previous) => {
            const meta = transaction.getMeta(documentSearchPluginKey) as SearchMeta | undefined
            if (meta) return pluginStateFor(transaction.doc, meta.state)
            if (!transaction.docChanged || previous.query.length === 0) return previous

            const active = previous.matches[previous.activeIndex]
            const anchor = active
              ? transaction.mapping.map(active.from, 1)
              : transaction.selection.from
            return pluginStateFor(
              transaction.doc,
              snapshotFor(transaction.doc, previous.query, anchor)
            )
          }
        },
        props: {
          decorations: (state) => documentSearchPluginKey.getState(state)?.decorations ?? null
        }
      })
    ]
  }
})
