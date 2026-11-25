import { GRILLING_TYPES } from '../../../../shared/types/issue'
import { findOpenQuestions, OpenQuestionsFormatError, questionGap } from '../../../ai/questions'

/**
 * Finds clarifying questions for the notebook. In a project they become tickets (`Source: questions`)
 * answered from the Questions tab: `{ questions, issues }`. Outside a project: `{ questions }` only.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const store = useNotebookStore()
  const [notebook, sources] = await withStoreErrors(() => Promise.all([store.require(id), store.listSources(id)]))
  const existing = notebook.projectId
    ? (await withStoreErrors(() => store.issues(id))).filter(i => GRILLING_TYPES.includes(i.type ?? ''))
    : []

  const { auth, reason } = aiAuth()
  if (auth === 'none') throw createError({ status: 503, message: reason })
  let questions
  try {
    questions = await findOpenQuestions(
      { notebookMarkdown: notebook.docMarkdown ?? '', sources, existing: existing.map(({ title, question }) => ({ title, ...(question && { question }) })) },
      { model: smartModel() }
    )
  } catch (error) {
    if (error instanceof OpenQuestionsFormatError) throw createError({ status: 502, message: error.message })
    throw error
  }
  if (!notebook.projectId) return { questions }
  const issues = await withStoreErrors(() => store.saveFoundQuestions(id, questions.map(questionGap)))
  return { questions, issues }
})
