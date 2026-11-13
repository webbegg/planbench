import { describe, expect, it } from 'vitest'
import { adfToMarkdown, type AdfNode } from '../../server/sources/adf'

const doc = (...content: AdfNode[]): AdfNode => ({ type: 'doc', version: 1, content })
const p = (...content: AdfNode[]): AdfNode => ({ type: 'paragraph', content })
const t = (text: string, marks?: AdfNode['marks']): AdfNode => ({ type: 'text', text, ...(marks && { marks }) })
const li = (...content: AdfNode[]): AdfNode => ({ type: 'listItem', content })

describe('adfToMarkdown', () => {
  it('renders paragraphs and text marks', () => {
    expect(adfToMarkdown(doc(
      p(t('Pay with '), t('Apple Pay', [{ type: 'strong' }]), t(', '), t('fast', [{ type: 'em' }]), t(' via '), t('pay()', [{ type: 'code' }])),
      p(t('See '), t('docs', [{ type: 'link', attrs: { href: 'https://acme.dev/docs' } }]), t(' and '), t('old', [{ type: 'strike' }]))
    ))).toBe('Pay with **Apple Pay**, *fast* via `pay()`\n\nSee [docs](https://acme.dev/docs) and ~~old~~')
  })

  it('renders headings, rules and hard breaks', () => {
    expect(adfToMarkdown(doc(
      { type: 'heading', attrs: { level: 2 }, content: [t('Goals')] },
      p(t('line one'), { type: 'hardBreak' }, t('line two')),
      { type: 'rule' }
    ))).toBe('## Goals\n\nline one  \nline two\n\n---')
  })

  it('renders bullet, ordered and nested lists', () => {
    expect(adfToMarkdown(doc(
      { type: 'bulletList', content: [li(p(t('one'))), li(p(t('two')), { type: 'orderedList', content: [li(p(t('sub a'))), li(p(t('sub b')))] })] },
      { type: 'orderedList', attrs: { order: 3 }, content: [li(p(t('third'))), li(p(t('fourth')))] }
    ))).toBe('- one\n- two\n  1. sub a\n  2. sub b\n\n3. third\n4. fourth')
  })

  it('renders code blocks, blockquotes and panels', () => {
    expect(adfToMarkdown(doc(
      { type: 'codeBlock', attrs: { language: 'ts' }, content: [t('const a = 1\nconst b = 2')] },
      { type: 'blockquote', content: [p(t('quoted'))] },
      { type: 'panel', attrs: { panelType: 'warning' }, content: [p(t('careful'))] }
    ))).toBe('```ts\nconst a = 1\nconst b = 2\n```\n\n> quoted\n\n> **Warning:** careful')
  })

  it('renders mentions and smart links', () => {
    expect(adfToMarkdown(doc(
      p(t('Ping '), { type: 'mention', attrs: { id: 'x', text: '@Ana' } }, t(' about '), { type: 'inlineCard', attrs: { url: 'https://acme.dev/a' } }),
      { type: 'blockCard', attrs: { url: 'https://acme.dev/b' } }
    ))).toBe('Ping @Ana about <https://acme.dev/a>\n\n<https://acme.dev/b>')
  })

  it('renders tables as GFM', () => {
    const cell = (type: string, text: string): AdfNode => ({ type, content: [p(t(text))] })
    expect(adfToMarkdown(doc({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('tableHeader', 'Market'), cell('tableHeader', 'Date')] },
        { type: 'tableRow', content: [cell('tableCell', 'ES'), cell('tableCell', 'a | b')] }
      ]
    }))).toBe('| Market | Date |\n| --- | --- |\n| ES | a \\| b |')
  })

  it('recurses into unknown nodes and tolerates empty input', () => {
    expect(adfToMarkdown(doc({ type: 'expand', attrs: { title: 'More' }, content: [p(t('hidden detail'))] }))).toBe('hidden detail')
    expect(adfToMarkdown(undefined)).toBe('')
    expect(adfToMarkdown(null)).toBe('')
  })
})
