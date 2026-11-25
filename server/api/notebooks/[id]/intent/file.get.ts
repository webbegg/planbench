import { IntentFileError, readIntentFile } from '../../../../intent/files'

/** Markdown preview of one INTENT pack file: `?path=INTENT.md`. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const notebook = await withStoreErrors(() => useNotebookStore().require(id))
  if (!notebook.repoPath) throw createError({ status: 400, message: 'Set a target repository in notebook settings' })

  const path = getQuery(event).path
  try {
    return await readIntentFile(notebook.repoPath, notebook.slug, typeof path === 'string' ? path : '')
  } catch (error) {
    if (error instanceof IntentFileError) throw createError({ status: error.status, message: error.message })
    throw error
  }
})
