/** A repository whose `.scratch/` folder holds its plans (one notebook per feature folder). */
export interface Project {
  id: string
  name: string
  /** Absolute path of the repository. */
  repoPath: string
  createdAt: string
}
