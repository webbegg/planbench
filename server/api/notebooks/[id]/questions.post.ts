import { findOpenQuestions, OpenQuestionsFormatError } from '../../../ai/questions'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const store = useNotebookStore()
  const [notebook, sources] = await withStoreErrors(() => Promise.all([store.require(id), store.listSources(id)]))

  const { auth, reason } = aiAuth()
  if (auth === 'none') throw createError({ status: 503, message: reason })
  try {
    const questions = await findOpenQuestions(
      { notebookMarkdown: notebook.docMarkdown ?? '', sources },
      { model: smartModel() }
    )
    return { questions }
  } catch (error) {
    if (error instanceof OpenQuestionsFormatError) throw createError({ status: 502, message: error.message })
    throw error
  }
})
