import { describe, expect, it } from 'vitest'
import { adapters, noteSource, resolveUrl } from '../../server/sources'
import { SourceError } from '../../server/sources/types'
import { ctx, fakeFetch } from './helpers'

const pick = (href: string) => adapters.find(a => a.match(new URL(href)))?.type

describe('adapter dispatch', () => {
  it('routes each URL to the first matching adapter, url as fallback', () => {
    expect(pick('https://acme.atlassian.net/browse/PAY-12')).toBe('jira')
    expect(pick('https://github.com/acme/shop')).toBe('github')
    expect(pick('https://example.com/spec.pdf')).toBe('pdf')
    expect(pick('https://example.com/blog/post')).toBe('url')
    expect(pick('http://example.com')).toBe('url')
  })

  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'not a url', '', 'ftp://example.com/x'])(
    'rejects %j with a SourceError',
    async (input) => {
      const { fetch, calls } = fakeFetch()
      const error = await resolveUrl(input, ctx(fetch)).catch(e => e)
      expect(error).toBeInstanceOf(SourceError)
      expect(error.status).toBe(400)
      expect(calls).toHaveLength(0)
    }
  )
})

describe('noteSource', () => {
  it('normalizes a free note', () => {
    expect(noteSource('  Kickoff  ', 'We ship **Friday**.')).toEqual({
      type: 'note',
      title: 'Kickoff',
      markdown: '# Kickoff\n\nWe ship **Friday**.\n',
      meta: {}
    })
  })

  it('requires a title', () => {
    expect(() => noteSource(' ', 'x')).toThrow(SourceError)
  })
})
