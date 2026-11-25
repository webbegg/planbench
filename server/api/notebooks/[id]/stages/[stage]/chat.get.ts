/** The stage's chat thread and the context chips the next message would send. */
export default defineEventHandler((event) => {
  return stageChatResponse(getRouterParam(event, 'id')!, getStageParam(event))
})
