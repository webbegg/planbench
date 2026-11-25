export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  await withStoreErrors(() => useNotebookStore().remove(id))
  return { ok: true }
})
