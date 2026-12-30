import { describe, it, expect } from 'vitest'
import {
  splitFrontmatter,
  joinFrontmatter,
  parseFrontmatterData,
  serializeFrontmatter,
  serializeFrontmatterPreservingFields
} from '@renderer/lib/tiptap/markdown-bridge'
import { EXACT_NUMBER_KEY } from '../../src/shared/exact-number'

describe('splitFrontmatter', () => {
  it('extracts frontmatter and body', () => {
    const content = '---\ntitle: Hello\n---\n# Body'
    const result = splitFrontmatter(content)
    expect(result.frontmatter).toBe('title: Hello')
    expect(result.body).toBe('# Body')
  })

  it('returns null frontmatter when none exists', () => {
    const content = '# Just a heading'
    const result = splitFrontmatter(content)
    expect(result.frontmatter).toBeNull()
    expect(result.body).toBe('# Just a heading')
  })

  it('returns null frontmatter for unclosed delimiters', () => {
    const content = '---\ntitle: Hello\n# No closing'
    const result = splitFrontmatter(content)
    expect(result.frontmatter).toBeNull()
    expect(result.body).toBe(content)
  })

  it('returns null frontmatter for empty block', () => {
    const content = '---\n---\n# Body'
    const result = splitFrontmatter(content)
    expect(result.frontmatter).toBeNull()
    expect(result.body).toBe('# Body')
  })

  it('handles empty file', () => {
    const result = splitFrontmatter('')
    expect(result.frontmatter).toBeNull()
    expect(result.body).toBe('')
  })

  it('handles frontmatter-only file (no body)', () => {
    const content = '---\ntitle: Only FM\n---\n'
    const result = splitFrontmatter(content)
    expect(result.frontmatter).toBe('title: Only FM')
    expect(result.body).toBe('')
  })

  it('handles multiline frontmatter', () => {
    const content = '---\ntitle: Hello\ntags:\n  - a\n  - b\n---\nBody text'
    const result = splitFrontmatter(content)
    expect(result.frontmatter).toBe('title: Hello\ntags:\n  - a\n  - b')
    expect(result.body).toBe('Body text')
  })
})

describe('joinFrontmatter', () => {
  it('joins frontmatter and body', () => {
    expect(joinFrontmatter('title: Hello', '# Body')).toBe('---\ntitle: Hello\n---\n# Body')
  })

  it('returns body only when frontmatter is null', () => {
    expect(joinFrontmatter(null, '# Body')).toBe('# Body')
  })

  it('joins frontmatter with empty body', () => {
    const result = joinFrontmatter('title: Test', '')
    expect(result).toBe('---\ntitle: Test\n---\n')
  })
})

describe('parseFrontmatterData', () => {
  it('parses string values', () => {
    const data = parseFrontmatterData('title: Hello World')
    expect(data.title).toBe('Hello World')
  })

  it('parses boolean values', () => {
    const data = parseFrontmatterData('draft: true\npublished: false')
    expect(data.draft).toBe(true)
    expect(data.published).toBe(false)
  })

  it('parses numeric values', () => {
    const data = parseFrontmatterData('count: 42\nrating: 3.5')
    expect(data.count).toBe(42)
    expect(data.rating).toBe(3.5)
  })

  it('preserves precision-sensitive numeric tokens', () => {
    const data = parseFrontmatterData(
      'total: 0.1234567890123456789012345678\nsequence: 9007199254740993'
    )
    expect(data.total).toEqual({
      [EXACT_NUMBER_KEY]: '0.1234567890123456789012345678'
    })
    expect(data.sequence).toEqual({ [EXACT_NUMBER_KEY]: '9007199254740993' })
  })

  it('parses nested formula JSON values through the YAML AST', () => {
    const data = parseFrontmatterData(
      'summary:\n  subtotal: 12.5\n  flags:\n    - paid\n    - priority'
    )
    expect(data.summary).toEqual({
      subtotal: 12.5,
      flags: ['paid', 'priority']
    })
  })

  it('parses inline arrays', () => {
    const data = parseFrontmatterData('tags: [a, b, c]')
    expect(data.tags).toEqual(['a', 'b', 'c'])
  })

  it('parses block arrays', () => {
    const data = parseFrontmatterData('tags:\n  - one\n  - two')
    expect(data.tags).toEqual(['one', 'two'])
  })

  it('unquotes quoted strings', () => {
    const data = parseFrontmatterData('title: "Hello"')
    expect(data.title).toBe('Hello')
  })

  it('converts empty values to empty string', () => {
    const data = parseFrontmatterData('empty:')
    expect(data.empty).toBe('')
  })

  it('returns empty object for empty string', () => {
    const data = parseFrontmatterData('')
    expect(data).toEqual({})
  })
})

describe('serializeFrontmatter', () => {
  it('serializes simple values', () => {
    const yaml = serializeFrontmatter({ title: 'Hello', count: 42, draft: true })
    expect(yaml).toContain('title: Hello')
    expect(yaml).toContain('count: 42')
    expect(yaml).toContain('draft: true')
  })

  it('serializes arrays as block style', () => {
    const yaml = serializeFrontmatter({ tags: ['a', 'b'] })
    expect(yaml).toBe('tags:\n  - a\n  - b')
  })

  it('serializes empty arrays', () => {
    const yaml = serializeFrontmatter({ tags: [] })
    expect(yaml).toBe('tags:')
  })

  it('quotes ambiguous string values', () => {
    const yaml = serializeFrontmatter({ val: 'true', num: '42' })
    expect(yaml).toContain('val: "true"')
    expect(yaml).toContain('num: "42"')
  })

  it('preserves types through parse/serialize roundtrip', () => {
    const original = { title: 'Test', count: 5, draft: false, tags: ['x', 'y'] }
    const yaml = serializeFrontmatter(original)
    const parsed = parseFrontmatterData(yaml)
    expect(parsed.title).toBe('Test')
    expect(parsed.count).toBe(5)
    expect(parsed.draft).toBe(false)
    expect(parsed.tags).toEqual(['x', 'y'])
  })

  it('round-trips multiline string values', () => {
    const address = 'Line one\nLine two\nLine three'
    const yaml = serializeFrontmatter({ address })

    expect(parseFrontmatterData(yaml)).toEqual({ address })
  })
})

describe('serializeFrontmatterPreservingFields', () => {
  it('keeps formula YAML pairs byte-exact while updating sibling fields', () => {
    const original = [
      'price: 1',
      'total: 0.1234567890123456789012345678 # exact',
      'payload:',
      '  nested: 9007199254740993',
      '  values:',
      '    - 0.10000000000000001',
      'status: draft'
    ].join('\n')

    const parsed = parseFrontmatterData(original)
    parsed.price = 2
    parsed.status = 'paid'
    const output = serializeFrontmatterPreservingFields(original, parsed, ['total', 'payload'])

    expect(output).toContain('price: 2')
    expect(output).toContain('status: paid')
    expect(output).toContain('total: 0.1234567890123456789012345678 # exact')
    expect(output).toContain(
      'payload:\n  nested: 9007199254740993\n  values:\n    - 0.10000000000000001'
    )
  })

  it('preserves one spaced computed pair and the exact Markdown body suffix', () => {
    const original =
      '---\ntitle: Alice\nClient Detail: "Acme Corp" # computed\nstatus: draft\n---\n\n# Alice\nBody stays intact.\n'
    const { frontmatter, body } = splitFrontmatter(original)
    const parsed = parseFrontmatterData(frontmatter ?? '')
    parsed.status = 'paid'

    const yaml = serializeFrontmatterPreservingFields(frontmatter, parsed, ['Client Detail'])
    const output = joinFrontmatter(yaml, body)

    expect(output.match(/^Client Detail:/gm)).toHaveLength(1)
    expect(output).toBe(
      '---\ntitle: Alice\nClient Detail: "Acme Corp" # computed\nstatus: paid\n---\n\n# Alice\nBody stays intact.\n'
    )
  })
})

describe('roundtrip', () => {
  it('split then join preserves content', () => {
    const original = '---\ntitle: Test\ntags:\n  - a\n  - b\n---\n# Hello\n\nWorld'
    const { frontmatter, body } = splitFrontmatter(original)
    const reassembled = joinFrontmatter(frontmatter, body)
    expect(reassembled).toBe(original)
  })
})
