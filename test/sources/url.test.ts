import { describe, expect, it, vi } from 'vitest'
import { resolveUrl } from '../../server/sources'
import { SourceError } from '../../server/sources/types'
import { ctx, fakeFetch, fixture } from './helpers'

vi.mock('unpdf', () => ({
  extractText: vi.fn(async () => ({ totalPages: 2, text: 'Page one text\n\nPage two text' }))
}))

const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })

describe('url adapter', () => {
  it('extracts the main content as markdown', async () => {
    const { fetch, calls } = fakeFetch(url => url === 'https://blog.acme.dev/checkout' ? html(fixture('article.html')) : undefined)
    const source = await resolveUrl('https://blog.acme.dev/checkout', ctx(fetch))

    expect(calls).toHaveLength(1)
    expect(calls[0]!.init?.signal).toBeInstanceOf(AbortSignal)
    expect(source.type).toBe('url')
    expect(source.url).toBe('https://blog.acme.dev/checkout')
    // Readability keeps the whole <title> when its first segment is shorter than 3 words
    expect(source.title).toBe('Checkout redesign | Acme Blog')
    expect(source.markdown.startsWith('# Checkout redesign | Acme Blog\n\n- **URL:** https://blog.acme.dev/checkout')).toBe(true)
    expect(source.markdown).toContain('**Apple Pay**')
    expect(source.markdown).toMatch(/^-\s+One-tap payment for returning customers$/m)
    expect(source.markdown).toContain('| Market | Date |')
    expect(source.markdown).toContain('[payments docs](https://blog.acme.dev/docs/payments)')
    expect(source.markdown).not.toContain('NAVIGATION-NOISE')
    expect(source.markdown).not.toContain('FOOTER-NOISE')
  })

  it('falls back to <title> when Readability finds no article', async () => {
    const { fetch } = fakeFetch(() => html('<html><head><title>Tiny page</title></head><body><p>Hi</p></body></html>'))
    const source = await resolveUrl('https://example.com/', ctx(fetch))
    expect(source.title).toBe('Tiny page')
    expect(source.markdown).toContain('Hi')
  })

  it('maps HTTP failures to a SourceError', async () => {
    const { fetch } = fakeFetch(() => new Response('nope', { status: 500 }))
    const error = await resolveUrl('https://example.com/down', ctx(fetch)).catch(e => e)
    expect(error).toBeInstanceOf(SourceError)
    expect(error.status).toBe(502)
  })

  it('rejects bodies over 5 MB', async () => {
    const big = new Response('x', { headers: { 'content-type': 'text/html', 'content-length': String(6 * 1024 * 1024) } })
    const { fetch } = fakeFetch(() => big)
    const error = await resolveUrl('https://example.com/huge', ctx(fetch)).catch(e => e)
    expect(error).toBeInstanceOf(SourceError)
    expect(error.status).toBe(413)
  })

  it('delegates to the pdf adapter when the server answers application/pdf', async () => {
    const { fetch } = fakeFetch(() => new Response(new Uint8Array([37, 80, 68, 70]), { headers: { 'content-type': 'application/pdf' } }))
    const source = await resolveUrl('https://example.com/download?id=7', ctx(fetch))
    expect(source.type).toBe('pdf')
    expect(source.meta.pages).toBe(2)
    expect(source.markdown).toContain('Page one text')
  })
})

describe('pdf adapter', () => {
  it('extracts text from .pdf URLs', async () => {
    const { fetch, calls } = fakeFetch(() => new Response(new Uint8Array([37, 80, 68, 70]), { headers: { 'content-type': 'application/pdf' } }))
    const source = await resolveUrl('https://example.com/files/Payment-Spec.pdf', ctx(fetch))
    expect(calls).toHaveLength(1)
    expect(source).toMatchObject({ type: 'pdf', url: 'https://example.com/files/Payment-Spec.pdf', title: 'Payment-Spec', meta: { pages: 2 } })
    expect(source.markdown).toBe('# Payment-Spec\n\n- **URL:** https://example.com/files/Payment-Spec.pdf\n- **Pages:** 2\n\nPage one text\n\nPage two text\n')
  })

  it('rejects a .pdf URL that does not serve a PDF', async () => {
    const { fetch } = fakeFetch(() => html('<p>login required</p>'))
    const error = await resolveUrl('https://example.com/x.pdf', ctx(fetch)).catch(e => e)
    expect(error).toBeInstanceOf(SourceError)
    expect(error.status).toBe(422)
  })
})
