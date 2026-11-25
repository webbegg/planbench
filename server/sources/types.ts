import type { SourceType } from '../../shared/types/notebook'

/** Normalized snapshot an adapter produces; stored as a `Source` by the notebook store. */
export interface ResolvedSource {
  type: SourceType
  url?: string
  title: string
  markdown: string
  meta: Record<string, unknown>
}

export interface SourceContext {
  fetch: typeof globalThis.fetch
  config: {
    githubToken?: string
    jira?: { site?: string, email?: string, apiToken?: string }
  }
}

export interface SourceAdapter {
  type: SourceType
  match(url: URL): boolean
  resolve(url: URL, ctx: SourceContext): Promise<ResolvedSource>
}

/** Resolution failure the API turns into an HTTP error. */
export class SourceError extends Error {
  constructor(message: string, public status = 422) {
    super(message)
  }
}
