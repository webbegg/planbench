// The package ships no types; the reference keeps the ambient declaration visible to every tsconfig project (tests included)
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./turndown-plugin-gfm.d.ts" />
import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'
import { fetchPage, readCapped } from './http'
import { renderSource } from './markdown'
import { pdfFromResponse } from './pdf'
import type { SourceAdapter } from './types'

function toMarkdown(html: string) {
  const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
  turndown.use(gfm)
  turndown.remove(['script', 'style', 'noscript'])
  return turndown.turndown(html)
}

/** Readability main content of an HTML page; falls back to the whole body. */
export function htmlToSource(url: URL, html: string) {
  const { document } = parseHTML(html)
  // Readability resolves relative links against these; linkedom leaves them empty
  Object.defineProperty(document, 'baseURI', { value: url.href })
  Object.defineProperty(document, 'documentURI', { value: url.href })
  const pageTitle = document.querySelector('title')?.textContent?.trim()
  const article = new Readability(document as unknown as ConstructorParameters<typeof Readability>[0]).parse()
  const title = article?.title?.trim() || pageTitle || url.hostname
  const body = article?.content ? toMarkdown(article.content) : toMarkdown(parseHTML(html).document.body?.innerHTML ?? '')
  return {
    title,
    markdown: renderSource(title, [['URL', url.href], ['Site', article?.siteName], ['Author', article?.byline]], body),
    meta: {
      ...(article?.siteName && { siteName: article.siteName }),
      ...(article?.byline && { byline: article.byline }),
      ...(article?.excerpt && { excerpt: article.excerpt })
    }
  }
}

export const urlAdapter: SourceAdapter = {
  type: 'url',
  match: url => url.protocol === 'http:' || url.protocol === 'https:',
  async resolve(url, ctx) {
    const res = await fetchPage(url, ctx, 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8')
    if (res.headers.get('content-type')?.toLowerCase().includes('application/pdf')) return pdfFromResponse(url, res)
    const html = new TextDecoder().decode(await readCapped(res))
    return { type: 'url', url: url.href, ...htmlToSource(url, html) }
  }
}
