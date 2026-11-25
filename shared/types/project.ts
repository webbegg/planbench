/** A repository whose `.scratch/` folder holds its plans (one notebook per feature folder). */
export interface Project {
  id: string
  name: string
  /** Absolute path of the repository. */
  repoPath: string
  /** The https/SSH remote it was cloned from, when the app cloned it. */
  remoteUrl?: string
  createdAt: string
}
