import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const renderer = resolve(__dirname, '../../src/renderer/components')
const source = (path: string) => readFileSync(resolve(renderer, path), 'utf8')

describe('light-theme hierarchy styles', () => {
  it('gives active tabs an elevated fill and visible separators', () => {
    const tab = source('TabItem.svelte')

    expect(tab).toContain(":global(html[data-theme='light']) .tab-item-shell.active")
    expect(tab).toContain('background: var(--color-surface-elevated, #ffffff)')
    expect(tab).toContain('inset 0 1px var(--color-border, #cbd5e1)')
  })

  it('uses theme-aware table hover colors and a light-only alternate row', () => {
    const row = source('table/TableRow.svelte')
    const addRow = source('table/TableAddRow.svelte')

    expect(row).toContain("html[data-theme='light']) .row.alternate")
    expect(row).toContain('--row-background: var(--color-surface)')
    expect(row).toContain('color-mix(in srgb, var(--color-text) 4%, var(--row-canvas))')
    expect(addRow).toContain('color-mix(in srgb, var(--color-text) 4%, var(--add-row-background))')
    expect(`${row}\n${addRow}`).not.toContain('color-mix(in srgb, #ffffff')
  })

  it('separates selected tree rows with both fill and an accent edge', () => {
    const tree = source('FileTreeNode.svelte')

    expect(tree).toContain(":global(html[data-theme='light']) .tree-row.active")
    expect(tree).toContain('color: var(--color-text, #1f2937)')
    expect(tree).toContain('box-shadow: inset 3px 0 var(--color-primary, #00899a)')
  })

  it('keeps sidebar hover and loading states theme-aware', () => {
    const sidebar = source('Sidebar.svelte')

    expect(sidebar).toContain('border-color: var(--color-border-hover, #3f3f46)')
    expect(sidebar).toContain('var(--overlay-border, rgba(255, 255, 255, 0.08)) 50%')
  })
})
