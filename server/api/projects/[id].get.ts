/** A project and its notebooks, reconciled with the repo's `.scratch/` folders. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const store = useNotebookStore()
  return withStoreErrors(async () => ({ project: await store.requireProject(id), notebooks: await store.syncProject(id) }))
})
