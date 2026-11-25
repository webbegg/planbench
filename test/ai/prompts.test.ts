import { describe, expect, it } from 'vitest'
import { sourceDocument, sourceDocuments } from '../../server/ai/prompts'
import { makeSource } from './helpers'

describe('sourceDocument', () => {
  it('renders an indexed XML document with id, title, type and url', () => {
    const doc = sourceDocument(makeSource({ id: 'abc', title: 'PROJ-1 Checkout', type: 'jira', url: 'https://x.atlassian.net/browse/PROJ-1', markdown: '# Body' }), 2)
    expect(doc).toBe(
      '<document index="2">\n'
      + '<source>src:abc — PROJ-1 Checkout (jira) https://x.atlassian.net/browse/PROJ-1</source>\n'
      + '<document_content>\n# Body\n</document_content>\n'
      + '</document>'
    )
  })

  it('omits the url for notes', () => {
    const doc = sourceDocument(makeSource({ id: 'n1', title: 'Idea', type: 'note', url: undefined }), 1)
    expect(doc).toContain('<source>src:n1 — Idea (note)</source>')
  })

  it('truncates long markdown with a visible marker', () => {
    const doc = sourceDocument(makeSource({ markdown: 'a'.repeat(50) }), 1, { maxChars: 10 })
    expect(doc).toContain(`${'a'.repeat(10)}\n[truncated]`)
    expect(doc).not.toContain('a'.repeat(11))
  })

  it('defaults to 40k chars per source', () => {
    const short = sourceDocument(makeSource({ markdown: 'b'.repeat(40_000) }), 1)
    expect(short).not.toContain('[truncated]')
    const long = sourceDocument(makeSource({ markdown: 'b'.repeat(40_001) }), 1)
    expect(long).toContain('[truncated]')
  })
})

describe('sourceDocuments', () => {
  it('wraps all sources in <documents> with 1-based indexes', () => {
    const out = sourceDocuments([makeSource({ id: 's1' }), makeSource({ id: 's2' })])
    expect(out.startsWith('<documents>\n<document index="1">')).toBe(true)
    expect(out).toContain('<document index="2">\n<source>src:s2')
    expect(out.endsWith('</documents>')).toBe(true)
  })
})
