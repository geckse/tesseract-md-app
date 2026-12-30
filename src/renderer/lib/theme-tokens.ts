/**
 * Theme Tokens — mdvdb
 *
 * Complete light and dark token sets for the theme system.
 * Each key maps to a CSS custom property name (without the -- prefix).
 */

export type ThemeMode = 'light' | 'dark' | 'auto'
export type ResolvedTheme = 'light' | 'dark'

export interface ThemeTokens {
  'color-bg': string
  'color-surface': string
  'color-surface-dark': string
  'color-surface-elevated': string
  'color-canvas': string
  'color-graph-bg': string
  'color-surface-darker': string
  'color-border': string
  'color-border-hover': string
  'color-text': string
  'color-text-dim': string
  'color-text-white': string
  'color-text-syntax': string
  'color-text-muted': string
  'color-text-faint': string
  'color-success': string
  'color-warning': string
  'color-error': string
  'color-info': string
  'color-edge-in': string
  'color-edge-bidi': string
  'scrollbar-thumb': string
  'scrollbar-thumb-hover': string
  'overlay-hover': string
  'overlay-active': string
  'overlay-border': string
  'overlay-scrim': string
}

export const DARK_TOKENS: ThemeTokens = {
  'color-bg': '#0f0f10',
  'color-surface': '#161617',
  'color-surface-dark': '#0c0c0d',
  'color-surface-elevated': '#1e1e20',
  'color-canvas': '#0a0a0a',
  'color-graph-bg': '#0a0a0b',
  'color-surface-darker': '#070708',
  'color-border': '#27272a',
  'color-border-hover': '#3f3f46',
  'color-text': '#e4e4e7',
  'color-text-dim': '#8b8b94',
  'color-text-white': '#ffffff',
  'color-text-syntax': '#526366',
  'color-text-muted': '#a1a1aa',
  'color-text-faint': '#52525b',
  'color-success': '#34d399',
  'color-warning': '#f59e0b',
  'color-error': '#ef4444',
  'color-info': '#60a5fa',
  'color-edge-in': '#FF6B6B',
  'color-edge-bidi': '#51CF66',
  'scrollbar-thumb': 'rgba(255, 255, 255, 0.10)',
  'scrollbar-thumb-hover': 'rgba(255, 255, 255, 0.20)',
  'overlay-hover': 'rgba(255, 255, 255, 0.06)',
  'overlay-active': 'rgba(255, 255, 255, 0.10)',
  'overlay-border': 'rgba(255, 255, 255, 0.08)',
  'overlay-scrim': 'rgba(0, 0, 0, 0.5)'
}

export const LIGHT_TOKENS: ThemeTokens = {
  'color-bg': '#ffffff',
  'color-surface': '#f8fafc',
  'color-surface-dark': '#e9eef5',
  'color-surface-elevated': '#ffffff',
  'color-canvas': '#ffffff',
  'color-graph-bg': '#f4f7fa',
  'color-surface-darker': '#f3f5f8',
  'color-border': '#cbd5e1',
  'color-border-hover': '#94a3b8',
  'color-text': '#1f2937',
  'color-text-dim': '#4b596a',
  'color-text-white': '#0f172a',
  'color-text-syntax': '#66758a',
  'color-text-muted': '#5e6b7b',
  'color-text-faint': '#768395',
  'color-success': '#15803d',
  'color-warning': '#b45309',
  'color-error': '#dc2626',
  'color-info': '#1d4ed8',
  'color-edge-in': '#dc2626',
  'color-edge-bidi': '#15803d',
  'scrollbar-thumb': 'rgba(0, 0, 0, 0.18)',
  'scrollbar-thumb-hover': 'rgba(0, 0, 0, 0.30)',
  'overlay-hover': 'rgba(0, 0, 0, 0.05)',
  'overlay-active': 'rgba(0, 0, 0, 0.09)',
  'overlay-border': 'rgba(0, 0, 0, 0.12)',
  'overlay-scrim': 'rgba(0, 0, 0, 0.35)'
}

/** All token keys */
export const TOKEN_KEYS = Object.keys(DARK_TOKENS) as (keyof ThemeTokens)[]
