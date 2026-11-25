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

/** What the add-project flow learns about a typed path (read from files; no git process). */
export interface FolderInfo {
  path: string
  exists: boolean
  isDirectory: boolean
  /** Inside a git work tree. */
  isRepo: boolean
  /** Top folder of that work tree. */
  root?: string
  /** Current branch; undefined when detached. */
  branch?: string
  /** `origin` URL. */
  remote?: string
  /** Default project name (folder name). */
  name: string
}

export interface FolderEntry {
  name: string
  fullPath: string
  isRepo: boolean
}

export interface BrowseResult {
  /** The folder that was listed. */
  parentPath: string
  entries: FolderEntry[]
}

/** `GET /api/projects/inspect`: the folder plus the project already using it. */
export interface InspectResponse extends FolderInfo {
  project?: Project
}

/** `POST /api/projects` and `POST /api/projects/clone` when nothing has to be cloned. */
export interface AddProjectResponse {
  project: Project
  /** The repository was already a project: it is opened instead. */
  existed: boolean
}

export interface ClonePlan {
  remoteUrl: string
  name: string
  dest: string
  /** Already a project. */
  project?: Project
}

export type CloneStage = 'connecting' | 'counting' | 'receiving' | 'resolving' | 'checkout'
export interface CloneProgress {
  stage: CloneStage
  percent?: number
  detail?: string
}
export type CloneFailureReason = 'auth' | 'host-key' | 'not-found' | 'network' | 'cancelled' | 'exists'

export interface CloneJobView {
  id: string
  remoteUrl: string
  name: string
  dest: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  progress?: CloneProgress
  /** Running with no git output for 20 s. */
  stalled: boolean
  error?: string
  reason?: CloneFailureReason
  projectId?: string
  startedAt: string
  finishedAt?: string
}

export interface ProjectsOptions {
  cloneRoot: string
  home: string
  /** Folder browsing and inspection (off when the app is exposed beyond this machine). */
  canBrowse: boolean
}
