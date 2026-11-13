import { SourceError, type SourceContext } from '../sources/types'

/** Adapter context from runtime config. GITHUB_TOKEN is read at runtime so it never lands in the build. */
export function sourceContext(): SourceContext {
  const config = useRuntimeConfig()
  return {
    fetch: globalThis.fetch,
    config: {
      githubToken: config.github.token || process.env.GITHUB_TOKEN || undefined,
      jira: {
        site: config.jira.site || undefined,
        email: config.jira.email || undefined,
        apiToken: config.jira.apiToken || undefined
      }
    }
  }
}

/** Maps adapter failures to HTTP errors (store errors are handled by `withStoreErrors`). */
export async function withSourceErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof SourceError) {
      throw createError({ status: error.status, message: error.message })
    }
    throw error
  }
}
