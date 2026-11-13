import type { JSONContent } from '@tiptap/core'

export type SourceType = 'note' | 'url' | 'pdf' | 'github' | 'jira'

export interface Notebook {
  id: string
  title: string
  /** Filename-safe folder name used for `intent/<slug>/`. */
  slug: string
  /** Absolute path of the target repository the INTENT pack is written into. */
  repoPath?: string
  /** Absolute path of a brigadev feature doc (`~/.brigadev/<project>/tasks/<feature>.md`) to track progress from. */
  progressDoc?: string
  /** Editor document (TipTap JSON). */
  doc?: JSONContent
  /** Markdown export of `doc` (resource blocks render as `[src:<id>]` citations). */
  docMarkdown?: string
  createdAt: string
  updatedAt: string
}

export interface Source {
  id: string
  notebookId: string
  type: SourceType
  url?: string
  title: string
  /** Normalized markdown snapshot of the resource. */
  markdown: string
  /** Adapter-specific metadata (status, author, labels, repo, ...). */
  meta: Record<string, unknown>
  /** AI summary with quotes, filled on demand. */
  summary?: string
  fetchedAt: string
}
