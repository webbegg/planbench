/**
 * Splits the approved implementation plan (or quick plan) into `Type: task` tickets in
 * `.scratch/<slug>/issues/`. A coding agent works them and sets each ticket's `Status:`.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return withStoreErrors(() => useNotebookStore().createTasks(id))
})
