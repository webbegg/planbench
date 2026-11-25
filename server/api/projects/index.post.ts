import { z } from 'zod'

const name = z.string().max(200).optional()
const body = z.union([
  z.object({ repoPath: z.string().min(1), name }).strict(),
  z.object({ remoteUrl: z.string().min(1).max(500), name }).strict()
])

/** Adds a project from a local repository folder, or clones an https/SSH remote first. */
export default defineEventHandler(async (event) => {
  const input = await readBodyWith(event, body)
  const store = useNotebookStore()
  return withStoreErrors(() => 'remoteUrl' in input ? store.cloneProject(input) : store.createProject(input))
})
