export default defineEventHandler(event => stagesResponse(getRouterParam(event, 'id')!))
