import { resolveUrl } from '../../../../../sources'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const sourceId = getRouterParam(event, 'sourceId')!
  const store = useNotebookStore()
  const source = await store.getSource(id, sourceId)
  if (!source) throw createError({ status: 404, message: 'Source not found' })
  if (source.type === 'note' || !source.url) throw createError({ status: 400, message: 'Notes cannot be refreshed' })

  const resolved = await withSourceErrors(() => resolveUrl(source.url!, sourceContext()))
  return withStoreErrors(() => store.updateSource(id, sourceId, {
    type: resolved.type,
    url: resolved.url,
    title: resolved.title,
    markdown: resolved.markdown,
    meta: resolved.meta,
    summary: undefined,
    fetchedAt: new Date().toISOString()
  }))
})
