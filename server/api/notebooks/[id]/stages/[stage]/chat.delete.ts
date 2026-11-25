/** Clears the stage's chat thread. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const stage = getStageParam(event)
  const { store } = await loadStageChat(id, stage)
  await store.clearChat(id, stage)
  return stageChatResponse(id, stage)
})
