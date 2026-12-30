import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('PDF text selection styling', () => {
  it('shows the selection background without repainting offset text glyphs', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/renderer/components/PdfViewer.svelte'),
      'utf-8'
    )
    const selectionRule = source.match(/\.textLayer ::selection\)\s*\{([^}]+)\}/)?.[1]

    expect(selectionRule).toContain('background:')
    expect(selectionRule).toContain('color: transparent')
    expect(selectionRule).toContain('-webkit-text-fill-color: transparent')
    expect(selectionRule).toContain('text-shadow: none')
  })
})
