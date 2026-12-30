import { describe, it, expect } from 'vitest'
import { DARK_TOKENS, LIGHT_TOKENS, TOKEN_KEYS } from '../../src/renderer/lib/theme-tokens'
import {
  contrastRatio,
  relativeLuminance,
  THEME_BACKGROUNDS
} from '../../src/renderer/lib/color-utils'

describe('DARK_TOKENS', () => {
  it('has all required token keys', () => {
    for (const key of TOKEN_KEYS) {
      expect(DARK_TOKENS[key]).toBeDefined()
      expect(DARK_TOKENS[key]).not.toBe('')
    }
  })

  it('has dark background values', () => {
    expect(DARK_TOKENS['color-bg']).toBe('#0f0f10')
    expect(DARK_TOKENS['color-surface']).toBe('#161617')
  })

  it('has light text values', () => {
    expect(DARK_TOKENS['color-text']).toBe('#e4e4e7')
    expect(DARK_TOKENS['color-text-dim']).toBe('#8b8b94')
    expect(DARK_TOKENS['color-text-white']).toBe('#ffffff')
  })

  it('has white overlay values', () => {
    expect(DARK_TOKENS['overlay-hover']).toContain('255, 255, 255')
    expect(DARK_TOKENS['overlay-active']).toContain('255, 255, 255')
    expect(DARK_TOKENS['overlay-border']).toContain('255, 255, 255')
  })
})

describe('LIGHT_TOKENS', () => {
  it('has all required token keys', () => {
    for (const key of TOKEN_KEYS) {
      expect(LIGHT_TOKENS[key]).toBeDefined()
      expect(LIGHT_TOKENS[key]).not.toBe('')
    }
  })

  it('has same keys as DARK_TOKENS', () => {
    const darkKeys = Object.keys(DARK_TOKENS).sort()
    const lightKeys = Object.keys(LIGHT_TOKENS).sort()
    expect(lightKeys).toEqual(darkKeys)
  })

  it('has light background values with white canvas', () => {
    expect(LIGHT_TOKENS['color-bg']).toBe('#ffffff')
    expect(LIGHT_TOKENS['color-canvas']).toBe('#ffffff')
    expect(LIGHT_TOKENS['color-bg']).not.toBe(DARK_TOKENS['color-bg'])
    expect(LIGHT_TOKENS['color-surface']).not.toBe(DARK_TOKENS['color-surface'])
  })

  it('has dark text values', () => {
    expect(LIGHT_TOKENS['color-text']).toBe('#1f2937')
    expect(LIGHT_TOKENS['color-text-dim']).toBe('#4b596a')
    expect(LIGHT_TOKENS['color-text-white']).toBe('#0f172a')
  })

  it('keeps common text readable across every light chrome layer', () => {
    const surfaces = [
      LIGHT_TOKENS['color-bg'],
      LIGHT_TOKENS['color-surface'],
      LIGHT_TOKENS['color-surface-dark'],
      LIGHT_TOKENS['color-surface-darker']
    ]

    for (const text of [
      LIGHT_TOKENS['color-text'],
      LIGHT_TOKENS['color-text-dim'],
      LIGHT_TOKENS['color-text-muted']
    ]) {
      for (const surface of surfaces) {
        expect(contrastRatio(text, surface)).toBeGreaterThanOrEqual(4.5)
      }
    }

    for (const surface of surfaces) {
      expect(contrastRatio(LIGHT_TOKENS['color-text-faint'], surface)).toBeGreaterThanOrEqual(3)
    }
  })

  it('orders content, controls, sidebar, and tab-strip surfaces intentionally', () => {
    const luminance = (key: keyof typeof LIGHT_TOKENS) => relativeLuminance(LIGHT_TOKENS[key])

    expect(luminance('color-bg')).toBeGreaterThan(luminance('color-surface'))
    expect(luminance('color-surface')).toBeGreaterThan(luminance('color-surface-darker'))
    expect(luminance('color-surface-darker')).toBeGreaterThan(luminance('color-surface-dark'))
    expect(contrastRatio(LIGHT_TOKENS['color-border'], LIGHT_TOKENS['color-bg'])).toBeGreaterThan(
      1.4
    )
    expect(THEME_BACKGROUNDS.light).toBe(LIGHT_TOKENS['color-surface-dark'])
  })

  it('keeps light-mode semantic colors readable on content', () => {
    for (const key of ['color-success', 'color-warning', 'color-error', 'color-info'] as const) {
      expect(contrastRatio(LIGHT_TOKENS[key], LIGHT_TOKENS['color-bg'])).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('has black overlay values (inverted from dark mode)', () => {
    expect(LIGHT_TOKENS['overlay-hover']).toContain('0, 0, 0')
    expect(LIGHT_TOKENS['overlay-active']).toContain('0, 0, 0')
    expect(LIGHT_TOKENS['overlay-border']).toContain('0, 0, 0')
  })

  it('light values differ from dark values for all color tokens', () => {
    const colorKeys = TOKEN_KEYS.filter(
      (k) => k.startsWith('color-') || k.startsWith('overlay-') || k.startsWith('scrollbar-')
    )
    for (const key of colorKeys) {
      expect(LIGHT_TOKENS[key]).not.toBe(DARK_TOKENS[key])
    }
  })
})

describe('TOKEN_KEYS', () => {
  it('lists all keys from DARK_TOKENS', () => {
    expect(TOKEN_KEYS).toHaveLength(Object.keys(DARK_TOKENS).length)
  })
})
