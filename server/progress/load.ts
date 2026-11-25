import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import type { PlanIssue } from '../../shared/types/issue'
import type { Notebook } from '../../shared/types/notebook'
import type { ProgressResponse, ProgressSnapshot, ProgressStatus, ProgressTask } from '../../shared/types/progress'
import { featureDir } from '../scratch/format'
import { parseBrigadevFeatureDoc, resolveBrigadevDoc } from './brigadev'
import { recentCommits } from './git'
import { countTasks } from './model'
import type { ParsedProgress } from './model'

/** Largest brigadev doc the Progress tab reads. */
export const MAX_PROGRESS_DOC_BYTES = 1024 * 1024

export interface LoadProgressOptions {
  /** Folder `progressDoc` must live in (default `~/.brigadev`). */
  brigadevRoot?: string
  /** The plan's tickets (`.scratch/<slug>/issues/`), for notebooks in a project. */
  issues?: PlanIssue[]
}

/** Ticket `Status:` words (lower-cased, spaces/underscores as dashes) → progress status. */
const TICKET_STATUS: Record<string, ProgressStatus> = {
  'open': 'pending',
  'todo': 'pending',
  'pending': 'pending',
  'ready': 'pending',
  'claimed': 'in_progress',
  'in-progress': 'in_progress',
  'wip': 'in_progress',
  'review': 'in_progress',
  'in-review': 'in_progress',
  'resolved': 'done',
  'done': 'done',
  'closed': 'done',
  'blocked': 'blocked',
  'needs-info': 'blocked',
  'dropped': 'dropped',
  'wontfix': 'dropped',
  'cancelled': 'dropped'
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Progress rows from the `Type: task` tickets; unknown statuses count as pending with a warning. */
export function ticketTasks(issues: PlanIssue[]): { tasks: ProgressTask[], warnings: string[] } {
  const warnings: string[] = []
  const tickets = issues.filter(i => i.type === 'task')
  const statusOf = (issue: PlanIssue) => {
    const word = (issue.status ?? 'open').replace(/[\s_]+/g, '-')
    const status = TICKET_STATUS[word]
    if (!status) warnings.push(`${issue.file}: unknown status "${issue.status}"`)
    return status ?? 'pending'
  }
  const statuses = new Map(tickets.map(i => [i.number, statusOf(i)]))
  const tasks = tickets.map((issue): ProgressTask => {
    const status = statuses.get(issue.number)!
    const waiting = issue.blockedBy.filter(n => !['done', 'dropped'].includes(statuses.get(n) ?? 'pending'))
    const prefix = issue.task && /^T\d+$/.test(issue.task) ? new RegExp(`^${issue.task}\\s*[:.—–-]\\s*`, 'i') : undefined
    const title = prefix ? issue.title.replace(prefix, '') : issue.title
    return {
      id: issue.task ?? `#${pad(issue.number)}`,
      title,
      status,
      evidence: issue.file,
      ...(waiting.length && status !== 'done' && status !== 'dropped' && { note: `Waiting on ${waiting.map(n => `#${pad(n)}`).join(', ')}` })
    }
  })
  return { tasks, warnings }
}

function snapshot(source: ProgressSnapshot['source'], path: string, parsed: ParsedProgress, updatedAt: string): ProgressSnapshot {
  return { source, path, updatedAt, ...parsed }
}

function failed(source: ProgressSnapshot['source'], path: string, message: string): ProgressSnapshot {
  return { source, path, tasks: [], log: [], warnings: [message], counts: countTasks([]), updatedAt: new Date().toISOString() }
}

async function loadTickets(dir: string, slug: string, issues: PlanIssue[]): Promise<ProgressSnapshot | undefined> {
  const { tasks, warnings } = ticketTasks(issues)
  if (!tasks.length) return undefined
  const mtimes = await Promise.all(issues.filter(i => i.type === 'task')
    .map(i => lstat(join(dir, i.file)).then(s => s.mtime.toISOString(), () => '')))
  const updatedAt = mtimes.sort().at(-1) || new Date().toISOString()
  return snapshot('tickets', `.scratch/${slug}/issues/`, { tasks, log: [], warnings, counts: countTasks(tasks) }, updatedAt)
}

async function loadBrigadev(path: string, root?: string): Promise<ProgressSnapshot> {
  try {
    const real = await resolveBrigadevDoc(path, root)
    const handle = await open(real, 'r')
    try {
      const info = await handle.stat()
      if (info.size > MAX_PROGRESS_DOC_BYTES) return failed('brigadev', path, 'Progress doc is larger than 1MB')
      const content = await handle.readFile({ encoding: 'utf8' })
      return snapshot('brigadev', path, parseBrigadevFeatureDoc(content), info.mtime.toISOString())
    } finally {
      await handle.close()
    }
  } catch (err) {
    return failed('brigadev', path, (err as Error).message)
  }
}

/** Everything the Progress tab shows for one notebook. Read errors become snapshot warnings. */
export async function loadProgress(notebook: Notebook, options: LoadProgressOptions = {}): Promise<ProgressResponse> {
  const res: ProgressResponse = { commits: [] }

  if (notebook.projectId && notebook.repoPath) {
    const dir = featureDir(notebook.repoPath, notebook.slug)
    res.ticketsPath = join(dir, 'issues')
    res.tickets = await loadTickets(dir, notebook.slug, options.issues ?? [])
  }
  if (notebook.progressDoc) res.brigadev = await loadBrigadev(notebook.progressDoc, options.brigadevRoot)

  if (notebook.repoPath) {
    const taskIds = [...new Set([...(res.tickets?.tasks ?? []), ...(res.brigadev?.tasks ?? [])].map(t => t.id))]
    res.commits = await recentCommits(notebook.repoPath, { since: notebook.createdAt, taskIds })
  }
  return res
}
