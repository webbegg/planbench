export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const sourceId = getRouterParam(event, 'sourceId')!
  await useNotebookStore().removeSource(id, sourceId)
  return { ok: true }
})
