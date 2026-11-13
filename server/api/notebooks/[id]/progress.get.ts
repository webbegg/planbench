import { loadProgress } from '../../../progress/load'

/** Progress of the notebook's implementation: progress.md, the brigadev doc and recent commits. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const store = useNotebookStore()
  const notebook = await withStoreErrors(() => store.require(id))
  return loadProgress(notebook, { brigadevRoot: store.brigadevRoot })
})
