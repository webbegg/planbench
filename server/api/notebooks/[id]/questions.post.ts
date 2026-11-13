import { aiConfigProblem } from '../../../ai/config'
import { findOpenQuestions } from '../../../ai/questions'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const store = useNotebookStore()
  const [notebook, sources] = await withStoreErrors(() => Promise.all([store.require(id), store.listSources(id)]))

  const problem = aiConfigProblem()
  if (problem) throw createError({ status: 503, message: problem })
  const questions = await findOpenQuestions(
    { notebookMarkdown: notebook.docMarkdown ?? '', sources },
    { model: smartModel() }
  )
  return { questions }
})
