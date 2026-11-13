import { githubAdapter } from './github'
import { jiraAdapter } from './jira'
import { renderSource } from './markdown'
import { pdfAdapter } from './pdf'
import { SourceError, type ResolvedSource, type SourceAdapter, type SourceContext } from './types'
import { urlAdapter } from './url'

export { SourceError } from './types'
export type { ResolvedSource, SourceAdapter, SourceContext } from './types'

/** First match wins; `url` matches any http(s) URL, so it must stay last. */
export const adapters: SourceAdapter[] = [jiraAdapter, githubAdapter, pdfAdapter, urlAdapter]

export function parseHttpUrl(input: string): URL {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new SourceError('Invalid URL', 400)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SourceError('Only http(s) URLs are supported', 400)
  }
  return url
}

export async function resolveUrl(input: string, ctx: SourceContext): Promise<ResolvedSource> {
  const url = parseHttpUrl(input)
  const adapter = adapters.find(a => a.match(url))
  if (!adapter) throw new SourceError('No adapter for this URL', 400)
  return adapter.resolve(url, ctx)
}

/** A free-form note typed by the user. */
export function noteSource(title: string, markdown: string): ResolvedSource {
  const clean = title.trim().slice(0, 200)
  if (!clean) throw new SourceError('Note title is required', 400)
  return { type: 'note', title: clean, markdown: renderSource(clean, [], markdown), meta: {} }
}
