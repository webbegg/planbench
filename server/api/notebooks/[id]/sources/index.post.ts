import { z } from 'zod'
import { noteSource, resolveUrl } from '../../../../sources'

const body = z.union([
  z.object({ url: z.string() }),
  z.object({ note: z.object({ title: z.string(), markdown: z.string() }) })
])

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const input = await readBodyWith(event, body)
  const store = useNotebookStore()
  await withStoreErrors(() => store.require(id))
  const resolved = await withSourceErrors(() =>
    'url' in input ? resolveUrl(input.url, sourceContext()) : Promise.resolve(noteSource(input.note.title, input.note.markdown))
  )
  return withStoreErrors(() => store.addSource(id, resolved))
})
