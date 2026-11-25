/** Forgets a project in the app; its repo and `.scratch/` files are untouched. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  await withStoreErrors(() => useNotebookStore().removeProject(id))
  return { ok: true }
})
