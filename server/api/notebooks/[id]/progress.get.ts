import { loadProgress } from '../../../progress/load'

/** Progress of the notebook's implementation: the plan's task tickets, the brigadev doc and recent commits. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const store = useNotebookStore()
  const [notebook, issues] = await withStoreErrors(() => Promise.all([store.require(id), store.issues(id)]))
  return loadProgress(notebook, { brigadevRoot: store.brigadevRoot, issues })
})
