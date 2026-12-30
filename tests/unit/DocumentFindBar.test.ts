import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte'
import { createWysiwygEditor, type WysiwygEditor } from '@renderer/lib/tiptap/editor-factory'
import DocumentFindBar from '@renderer/components/wysiwyg/DocumentFindBar.svelte'
import { detectPlatform } from '@renderer/lib/shortcuts'
import { MAX_DOCUMENT_REPLACE_ALL_MATCHES } from '@renderer/lib/tiptap/document-search-extension'

describe('DocumentFindBar', () => {
  let instance: WysiwygEditor | null = null

  afterEach(() => {
    instance?.destroy()
    instance = null
  })

  it('counts, navigates, replaces all, and closes from the keyboard', async () => {
    const editorHost = document.createElement('div')
    instance = createWysiwygEditor(editorHost, 'needle then needle and needle')
    const onclose = vi.fn()
    const onquerychange = vi.fn()

    render(DocumentFindBar, {
      props: {
        editor: instance.editor,
        initialQuery: 'needle',
        onquerychange,
        onclose
      }
    })

    const findInput = screen.getByRole('textbox', { name: 'Find in document' })
    await waitFor(() => expect(document.activeElement).toBe(findInput))
    expect(onquerychange).toHaveBeenCalledWith('needle')
    expect(onquerychange).not.toHaveBeenCalledWith('')
    expect(screen.getByText('1 of 3')).toBeTruthy()
    expect(editorHost.querySelectorAll('.document-search-match')).toHaveLength(3)

    const bubbled = vi.fn()
    document.addEventListener('keydown', bubbled)
    const platformModifier = detectPlatform() === 'mac' ? { metaKey: true } : { ctrlKey: true }
    await fireEvent.keyDown(findInput, { key: 's', ...platformModifier })
    expect(bubbled).toHaveBeenCalledOnce()
    bubbled.mockClear()
    await fireEvent.keyDown(findInput, { key: 'Tab' })
    expect(bubbled).not.toHaveBeenCalled()
    document.removeEventListener('keydown', bubbled)

    await fireEvent.click(screen.getByRole('button', { name: 'Next match' }))
    expect(screen.getByText('2 of 3')).toBeTruthy()
    await fireEvent.keyDown(findInput, { key: 'Enter', shiftKey: true })
    expect(screen.getByText('1 of 3')).toBeTruthy()

    await fireEvent.click(screen.getByRole('button', { name: 'Show replace' }))
    const replaceInput = screen.getByRole('textbox', { name: 'Replace with' })
    await fireEvent.input(replaceInput, { target: { value: 'found' } })
    await fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))
    expect(instance.getMarkdown()).toBe('found then found and found')
    expect(screen.getByText('No results')).toBeTruthy()

    await fireEvent.keyDown(findInput, { key: 'Escape' })
    expect(onclose).toHaveBeenCalledOnce()
    expect(editorHost.querySelectorAll('.document-search-match')).toHaveLength(0)
  })

  it('keeps replacement controls out of read-only search', () => {
    const editorHost = document.createElement('div')
    instance = createWysiwygEditor(editorHost, 'needle', { editable: false })

    render(DocumentFindBar, {
      props: {
        editor: instance.editor,
        initialQuery: 'needle',
        readOnly: true,
        onclose: vi.fn()
      }
    })

    expect(screen.queryByRole('button', { name: 'Show replace' })).toBeNull()
    expect(screen.getByText('1 of 1')).toBeTruthy()
  })

  it('explains when Replace All would create a pathological transaction', async () => {
    const editorHost = document.createElement('div')
    const original = Array.from({ length: MAX_DOCUMENT_REPLACE_ALL_MATCHES + 1 }, () => 'x').join(
      ' '
    )
    instance = createWysiwygEditor(editorHost, original)

    render(DocumentFindBar, {
      props: {
        editor: instance.editor,
        initialQuery: 'x',
        onclose: vi.fn()
      }
    })

    await fireEvent.click(await screen.findByRole('button', { name: 'Show replace' }))
    await fireEvent.input(screen.getByRole('textbox', { name: 'Replace with' }), {
      target: { value: 'y' }
    })
    await fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))

    expect(screen.getByText('Too many matches. Narrow the search before Replace All.')).toBeTruthy()
    expect(instance.getMarkdown()).toBe(original)
  })
})
