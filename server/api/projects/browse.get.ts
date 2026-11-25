import { homedir } from 'node:os'
import { z } from 'zod'
import type { BrowseResult } from '../../../shared/types/project'
import { browseFolders } from '../../projects/local'

const query = z.object({ path: z.string().min(1).max(4096) })

/** Folder autocomplete for the add-project path field (folders only; off when exposed). */
export default defineEventHandler(async (event): Promise<BrowseResult> => {
  requireFolderBrowsing()
  const { path } = await getValidatedQuery(event, query.parse)
  try {
    return await browseFolders(path, { home: homedir() })
  } catch (error) {
    throw createError({ status: 400, message: (error as Error).message })
  }
})
