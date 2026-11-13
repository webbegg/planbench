import type { H3Event } from 'h3'
import type { ZodType } from 'zod'
import type { NotebookStore } from './notebook-store'

let store: NotebookStore | undefined

/** App-wide notebook store on the `artifactos` storage mount (fs in `.data/artifactos` by default). */
export function useNotebookStore() {
  store ??= createNotebookStore(useStorage('artifactos'), {
    brigadevRoot: useRuntimeConfig().progress.brigadevRoot || undefined
  })
  return store
}

/** Maps store validation/lookup errors to HTTP errors. */
export async function withStoreErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof NotebookError) {
      throw createError({ status: error.status, message: error.message })
    }
    throw error
  }
}

export function readBodyWith<T>(event: H3Event, schema: ZodType<T>) {
  return readValidatedBody(event, body => schema.parse(body))
}
