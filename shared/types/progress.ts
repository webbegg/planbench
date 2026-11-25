export const PROGRESS_STATUSES = ['pending', 'in_progress', 'done', 'blocked', 'dropped'] as const

export type ProgressStatus = typeof PROGRESS_STATUSES[number]

export interface ProgressTask {
  id: string
  title: string
  status: ProgressStatus
  /** Spec ids the task covers, e.g. `S1` or `S1,S2`. */
  spec?: string
  /** Commit, PR, test output, ... */
  evidence?: string
  note?: string
}

export interface ProgressSpec {
  id: string
  text: string
}

export interface ProgressSnapshot {
  /** `tickets` = the plan's `Type: task` tickets in `.scratch/<slug>/issues/`; `brigadev` = a brigadev feature doc. */
  source: 'tickets' | 'brigadev'
  path: string
  title?: string
  tasks: ProgressTask[]
  log: string[]
  warnings: string[]
  /** File mtime (ISO). */
  updatedAt: string
  counts: Record<ProgressStatus, number>
  /** Brigadev `## Specs` lines. */
  specs?: ProgressSpec[]
}

export interface ProgressCommit {
  hash: string
  short: string
  author: string
  date: string
  subject: string
  /** Snapshot task ids mentioned in the subject as whole words. */
  taskIds: string[]
}

export interface ProgressResponse {
  tickets?: ProgressSnapshot
  brigadev?: ProgressSnapshot
  commits: ProgressCommit[]
  /** Absolute `<repo>/.scratch/<slug>/issues`, for notebooks in a project. */
  ticketsPath?: string
}
