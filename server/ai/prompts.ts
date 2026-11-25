import type { Source } from '../../shared/types/notebook'

/** Default per-source budget; keeps a notebook of a dozen sources within the long-context window. */
export const DEFAULT_MAX_SOURCE_CHARS = 40_000

export interface SourceDocumentOptions {
  maxChars?: number
}

export function truncate(text: string, maxChars = DEFAULT_MAX_SOURCE_CHARS) {
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n[truncated]` : text
}

/**
 * Renders one source as an Anthropic long-context document
 * (documents go first in the prompt, wrapped in XML tags; the query goes last).
 */
export function sourceDocument(source: Source, index: number, options: SourceDocumentOptions = {}) {
  const label = [`src:${source.id} — ${source.title} (${source.type})`, source.url].filter(Boolean).join(' ')
  return [
    `<document index="${index}">`,
    `<source>${label}</source>`,
    `<document_content>\n${truncate(source.markdown, options.maxChars)}\n</document_content>`,
    '</document>'
  ].join('\n')
}

/** All sources wrapped in `<documents>`, indexed from 1. */
export function sourceDocuments(sources: Source[], options: SourceDocumentOptions = {}) {
  return ['<documents>', ...sources.map((source, i) => sourceDocument(source, i + 1, options)), '</documents>'].join('\n')
}
