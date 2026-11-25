import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { InspectResponse } from '../../../shared/types/project'
import { expandHome, inspectFolder } from '../../projects/local'

const query = z.object({ path: z.string().min(1).max(4096) })

/** What a typed path is (missing, plain folder, repo root or subfolder, branch, origin) and its project. */
export default defineEventHandler(async (event): Promise<InspectResponse> => {
  requireFolderBrowsing()
  const path = expandHome((await getValidatedQuery(event, query.parse)).path.trim(), homedir())
  if (!isAbsolute(path)) throw createError({ status: 400, message: 'Enter an absolute path (or start with ~)' })
  const info = await inspectFolder(path)
  const project = (await useNotebookStore().listProjects()).find(p => p.repoPath === info.path)
  return { ...info, ...(project && { project }) }
})
