export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return withStoreErrors(async () => {
    const store = useNotebookStore()
    await store.require(id)
    return store.listSources(id)
  })
})
