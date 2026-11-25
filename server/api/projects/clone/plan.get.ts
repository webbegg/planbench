import { z } from 'zod'
import type { ClonePlan } from '../../../../shared/types/project'

const query = z.object({ url: z.string().min(1).max(500) })

/** Live preview while typing: the clone URL (shorthand expanded), name, destination and any existing project. */
export default defineEventHandler(async (event): Promise<ClonePlan> => {
  const { url } = await getValidatedQuery(event, query.parse)
  return withStoreErrors(() => useNotebookStore().planClone(url))
})
