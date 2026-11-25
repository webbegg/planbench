/** The notebook's ticket files (`.scratch/<feature>/issues/`); empty outside a project. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return withStoreErrors(() => useNotebookStore().issues(id))
})
