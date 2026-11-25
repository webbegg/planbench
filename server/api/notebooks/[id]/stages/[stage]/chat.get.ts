/** The stage's chat thread and the context chips the next message would send (`?readRepo=0`: without repo reads). */
export default defineEventHandler((event) => {
  const readRepo = getQuery(event).readRepo !== '0'
  return stageChatResponse(getRouterParam(event, 'id')!, getStageParam(event), { readRepo })
})
