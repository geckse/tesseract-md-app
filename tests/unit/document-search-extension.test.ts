import { afterEach, describe, expect, it } from 'vitest'
import { createWysiwygEditor, type WysiwygEditor } from '@renderer/lib/tiptap/editor-factory'
import {
  clearDocumentSearch,
  findDocumentMatches,
  getDocumentSearchSnapshot,
  MAX_DOCUMENT_SEARCH_DECORATIONS,
  MAX_DOCUMENT_REPLACE_ALL_MATCHES,
  moveToDocumentSearchMatch,
  replaceAllDocumentSearchMatches,
  replaceCurrentDocumentSearchMatch,
  selectedDocumentSearchQuery,
  setDocumentSearchQuery
} from '@renderer/lib/tiptap/document-search-extension'

describe('document search extension', () => {
  const instances: WysiwygEditor[] = []

  function create(
    content: string,
    editable = true
  ): { host: HTMLElement; instance: WysiwygEditor } {
    const host = document.createElement('div')
    const instance = createWysiwygEditor(host, content, { editable })
    instances.push(instance)
    return { host, instance }
  }

  afterEach(() => {
    for (const instance of instances.splice(0)) instance.destroy()
  })

  it('finds literal occurrences case-insensitively across inline formatting', () => {
    const { instance } = create('Plain **marked** text, a.b, axb, and a.b.')
    const doc = instance.editor.state.doc

    expect(findDocumentMatches(doc, 'plain marked text')).toHaveLength(1)
    expect(findDocumentMatches(doc, 'A.B')).toHaveLength(2)
    expect(findDocumentMatches(doc, '')).toEqual([])
  })

  it('highlights every match and wraps previous/next navigation', () => {
    const { host, instance } = create('needle then needle')
    const editor = instance.editor

    let snapshot = setDocumentSearchQuery(editor, 'needle', 0)
    expect(snapshot.activeIndex).toBe(0)
    expect(snapshot.matches).toHaveLength(2)
    expect(host.querySelectorAll('.document-search-match')).toHaveLength(2)
    expect(host.querySelectorAll('.document-search-match-active')).toHaveLength(1)

    snapshot = moveToDocumentSearchMatch(editor, -1)
    expect(snapshot.activeIndex).toBe(1)
    expect(editor.state.selection.from).toBe(snapshot.matches[1].from)

    snapshot = moveToDocumentSearchMatch(editor, 1)
    expect(snapshot.activeIndex).toBe(0)
  })

  it('pre-fills only short selections from one text block', () => {
    const { instance } = create('first paragraph\n\nsecond paragraph')
    const editor = instance.editor
    const [first] = findDocumentMatches(editor.state.doc, 'first')
    const [second] = findDocumentMatches(editor.state.doc, 'second')

    editor.commands.setTextSelection(first)
    expect(selectedDocumentSearchQuery(editor)).toBe('first')

    editor.commands.setTextSelection({ from: first.from, to: second.to })
    expect(selectedDocumentSearchQuery(editor)).toBe('')
  })

  it('caps rendered highlights without truncating the match count', () => {
    const matchCount = MAX_DOCUMENT_SEARCH_DECORATIONS + 25
    const { host, instance } = create(Array.from({ length: matchCount }, () => 'x').join(' '))

    const snapshot = setDocumentSearchQuery(instance.editor, 'x', 0)
    expect(snapshot.matches).toHaveLength(matchCount)
    expect(host.querySelectorAll('.document-search-match')).toHaveLength(
      MAX_DOCUMENT_SEARCH_DECORATIONS
    )
  })

  it('preserves shared inline formatting when replacing the active match', () => {
    const { instance } = create('**Needle** and needle')
    const editor = instance.editor

    setDocumentSearchQuery(editor, 'needle', 0)
    expect(replaceCurrentDocumentSearchMatch(editor, 'Found')).toBe(true)
    expect(instance.getMarkdown()).toBe('**Found** and needle')
    expect(getDocumentSearchSnapshot(editor).matches).toHaveLength(1)
  })

  it('replaces every match in one undoable transaction', () => {
    const { instance } = create('needle and NEEDLE and needle')
    const editor = instance.editor

    setDocumentSearchQuery(editor, 'needle', 0)
    expect(replaceAllDocumentSearchMatches(editor, 'found')).toEqual({
      replaced: 3,
      limited: false
    })
    expect(instance.getMarkdown()).toBe('found and found and found')

    expect(editor.commands.undo()).toBe(true)
    expect(instance.getMarkdown()).toBe('needle and NEEDLE and needle')
  })

  it('keeps the active occurrence mapped after a length-changing replace all', () => {
    const { instance } = create('cat cat cat')
    const editor = instance.editor
    const initialMatches = findDocumentMatches(editor.state.doc, 'cat')

    setDocumentSearchQuery(editor, 'cat', initialMatches[2].from)
    replaceAllDocumentSearchMatches(editor, 'cat!!!!!')

    const snapshot = getDocumentSearchSnapshot(editor)
    expect(snapshot.activeIndex).toBe(2)
    expect(editor.state.selection.from).toBe(snapshot.matches[2].from)
  })

  it('refuses pathological replace-all transactions without partial changes', () => {
    const matchCount = MAX_DOCUMENT_REPLACE_ALL_MATCHES + 1
    const original = Array.from({ length: matchCount }, () => 'x').join(' ')
    const { instance } = create(original)
    const editor = instance.editor

    setDocumentSearchQuery(editor, 'x')
    expect(replaceAllDocumentSearchMatches(editor, 'y')).toEqual({
      replaced: 0,
      limited: true
    })
    expect(instance.getMarkdown()).toBe(original)
  })

  it('keeps find available but blocks replacement in read-only documents', () => {
    const { instance } = create('needle and needle', false)
    const editor = instance.editor

    expect(setDocumentSearchQuery(editor, 'needle').matches).toHaveLength(2)
    expect(replaceCurrentDocumentSearchMatch(editor, 'found')).toBe(false)
    expect(replaceAllDocumentSearchMatches(editor, 'found')).toEqual({
      replaced: 0,
      limited: false
    })
    expect(instance.getMarkdown()).toBe('needle and needle')
  })

  it('makes exported helpers safe after editor teardown', () => {
    const { instance } = create('needle')
    const editor = instance.editor
    setDocumentSearchQuery(editor, 'needle')
    editor.destroy()
    const destroyedState = editor.state

    expect(getDocumentSearchSnapshot(editor)).toEqual({ query: '', matches: [], activeIndex: -1 })
    expect(setDocumentSearchQuery(editor, 'needle')).toEqual({
      query: 'needle',
      matches: [],
      activeIndex: -1
    })
    expect(moveToDocumentSearchMatch(editor, 1)).toEqual({
      query: '',
      matches: [],
      activeIndex: -1
    })
    expect(() => clearDocumentSearch(editor)).not.toThrow()
    expect(replaceCurrentDocumentSearchMatch(editor, 'found')).toBe(false)
    expect(replaceAllDocumentSearchMatches(editor, 'found')).toEqual({
      replaced: 0,
      limited: false
    })
    expect(editor.state).toBe(destroyedState)
  })
})
