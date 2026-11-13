import { aiConfigProblem } from '../../../../../ai/config'
import { summarizeSource } from '../../../../../ai/summarize'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const sourceId = getRouterParam(event, 'sourceId')!
  const store = useNotebookStore()
  const source = await store.getSource(id, sourceId)
  if (!source) throw createError({ status: 404, message: 'Source not found' })

  const problem = aiConfigProblem()
  if (problem) throw createError({ status: 503, message: problem })
  const summary = await summarizeSource(source, { model: fastModel() })
  return withStoreErrors(() => store.updateSource(id, sourceId, { summary }))
})
