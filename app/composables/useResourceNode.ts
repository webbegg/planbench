import type { JSONContent } from '@tiptap/core'
import type { SourceType } from '#shared/types/notebook'

/** Attributes stored on a `resource` node in the notebook document. */
export interface ResourceAttrs {
  sourceId: string
  type: SourceType
  title: string
  url?: string | null
}

/** Icon shown for each resource type. */
export const RESOURCE_ICONS: Record<SourceType, string> = {
  note: 'i-lucide-sticky-note',
  url: 'i-lucide-globe',
  pdf: 'i-lucide-file-text',
  github: 'i-simple-icons-github',
  jira: 'i-simple-icons-jira'
}

/** Node attributes for a source (what gets stored in the document). */
export function resourceAttrsFor(source: { id: string, type: SourceType, title: string, url?: string }): ResourceAttrs {
  return { sourceId: source.id, type: source.type, title: source.title, url: source.url ?? null }
}

/** Short status label from adapter metadata (GitHub `state`, Jira `status`). */
export function sourceStatus(meta: Record<string, unknown> | undefined): string | undefined {
  const value = meta?.state ?? meta?.status
  return typeof value === 'string' && value ? value : undefined
}

/**
 * Markdown citation for a resource block. Contract read by the INTENT writer:
 * `> [src:<sourceId>] **<title>** (<type>)` plus ` — <url>` when there is a url.
 */
export function resourceMarkdownLine(attrs: ResourceAttrs): string {
  const line = `> [src:${attrs.sourceId}] **${attrs.title}** (${attrs.type})`
  return attrs.url ? `${line} — ${attrs.url}` : line
}

/** The URL when `text` is exactly one http(s) URL (pasted link), otherwise null. */
export function singleHttpUrl(text: string): string | null {
  const candidate = text.trim()
  if (!candidate || /\s/.test(candidate)) return null
  try {
    const url = new URL(candidate)
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) return null
    return candidate
  } catch {
    return null
  }
}

/** Document nodes for `## Open questions` followed by a task list of the questions. */
export function openQuestionsContent(questions: string[]): JSONContent[] {
  if (!questions.length) return []
  return [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Open questions' }] },
    {
      type: 'taskList',
      content: questions.map(q => ({
        type: 'taskItem',
        attrs: { checked: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: q }] }]
      }))
    }
  ]
}
