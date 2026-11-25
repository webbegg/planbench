import { describe, expect, it } from 'vitest'
import { openQuestionsContent, resourceMarkdownLine, singleHttpUrl } from '../app/composables/useResourceNode'

describe('resourceMarkdownLine', () => {
  it('cites the source with title, type and url', () => {
    expect(resourceMarkdownLine({ sourceId: 'abc123', type: 'github', title: 'acme/shop#42', url: 'https://github.com/acme/shop/issues/42' }))
      .toBe('> [src:abc123] **acme/shop#42** (github) — https://github.com/acme/shop/issues/42')
  })

  it('omits the url part when the source has none', () => {
    expect(resourceMarkdownLine({ sourceId: 'n1', type: 'note', title: 'Kickoff notes' }))
      .toBe('> [src:n1] **Kickoff notes** (note)')
    expect(resourceMarkdownLine({ sourceId: 'n1', type: 'note', title: 'Kickoff notes', url: '' }))
      .toBe('> [src:n1] **Kickoff notes** (note)')
  })
})

describe('singleHttpUrl', () => {
  it('accepts one http(s) url, trimming surrounding whitespace', () => {
    expect(singleHttpUrl('https://acme.atlassian.net/browse/SHOP-12')).toBe('https://acme.atlassian.net/browse/SHOP-12')
    expect(singleHttpUrl('  http://example.com/a?b=1#c \n')).toBe('http://example.com/a?b=1#c')
  })

  it('rejects text that is not exactly one http(s) url', () => {
    expect(singleHttpUrl('see https://example.com')).toBeNull()
    expect(singleHttpUrl('https://a.com https://b.com')).toBeNull()
    expect(singleHttpUrl('https://a.com\nhttps://b.com')).toBeNull()
    expect(singleHttpUrl('ftp://example.com/file')).toBeNull()
    expect(singleHttpUrl('file:///etc/passwd')).toBeNull()
    expect(singleHttpUrl('example.com')).toBeNull()
    expect(singleHttpUrl('https://')).toBeNull()
    expect(singleHttpUrl('')).toBeNull()
  })
})

describe('openQuestionsContent', () => {
  it('builds an "Open questions" heading followed by an unchecked task list', () => {
    expect(openQuestionsContent(['Which auth flow?', 'Is IE needed?'])).toEqual([
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Open questions' }] },
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Which auth flow?' }] }] },
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Is IE needed?' }] }] }
        ]
      }
    ])
  })

  it('returns nothing to insert when there are no questions', () => {
    expect(openQuestionsContent([])).toEqual([])
  })
})
