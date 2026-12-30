import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createWysiwygEditor, type WysiwygEditor } from '@renderer/lib/tiptap/editor-factory'

const themeCss = readFileSync(
  resolve(__dirname, '../../src/renderer/lib/tiptap/wysiwyg-theme.css'),
  'utf8'
)

describe('WYSIWYG table overflow', () => {
  let editor: WysiwygEditor | null = null

  afterEach(() => {
    editor?.destroy()
    editor = null
  })

  it('keeps wide Markdown tables in a horizontally scrollable wrapper', () => {
    const host = document.createElement('div')
    editor = createWysiwygEditor(
      host,
      '| Date | Counterparty | Purpose | Amount | Category | Receipt | Status | Note |\n' +
        '| --- | --- | --- | --- | --- | --- | --- | --- |\n' +
        '| 2026-04-01 | Factory Berlin | Membership | -107.10 | Office | PDF | Filed | A very long note |'
    )

    const wrapper = host.querySelector('.ProseMirror > .tableWrapper')
    expect(wrapper).not.toBeNull()
    expect(wrapper?.querySelector(':scope > table')).not.toBeNull()

    const wrapperRule = themeCss.match(/\.ProseMirror \.tableWrapper\s*\{([^}]*)\}/)?.[1]
    expect(wrapperRule).toMatch(/max-width:\s*100%/)
    expect(wrapperRule).toMatch(/overflow-x:\s*auto/)
  })
})
