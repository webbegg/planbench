import { homedir } from 'node:os'
import { z } from 'zod'
import type { AddProjectResponse } from '../../../shared/types/project'
import { expandHome } from '../../projects/local'

const body = z.object({
  repoPath: z.string().min(1).max(4096),
  name: z.string().max(200).optional(),
  /** Run `git init` first when the folder is not a repository yet. */
  init: z.boolean().optional()
}).strict()

/** Adds a local repository folder as a project, or returns the project that already uses it. */
export default defineEventHandler(async (event): Promise<AddProjectResponse> => {
  const input = await readBodyWith(event, body)
  return withStoreErrors(() => useNotebookStore().addLocalProject({ ...input, repoPath: expandHome(input.repoPath.trim(), homedir()) }))
})
