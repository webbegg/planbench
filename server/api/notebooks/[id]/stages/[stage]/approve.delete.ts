/** Revokes the approval; downstream stages become locked again. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const stage = getStageParam(event)
  await withStoreErrors(() => useNotebookStore().revokeStage(id, stage))
  return stagesResponse(id)
})
