import { open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Notebook } from '../../shared/types/notebook'
import type { ProgressResponse, ProgressSnapshot } from '../../shared/types/progress'
import { IntentFileError, MAX_INTENT_FILE_BYTES, readIntentFile } from '../intent/files'
import { intentDir } from '../intent/writer'
import { parseBrigadevFeatureDoc, resolveBrigadevDoc } from './brigadev'
import { recentCommits } from './git'
import { countTasks } from './model'
import type { ParsedProgress } from './model'
import { parseProgressMarkdown, PROGRESS_FILE } from './protocol'

export interface LoadProgressOptions {
  /** Folder `progressDoc` must live in (default `~/.brigadev`). */
  brigadevRoot?: string
}

function snapshot(source: ProgressSnapshot['source'], path: string, parsed: ParsedProgress, updatedAt: string): ProgressSnapshot {
  return { source, path, updatedAt, ...parsed }
}

function failed(source: ProgressSnapshot['source'], path: string, message: string): ProgressSnapshot {
  return { source, path, tasks: [], log: [], warnings: [message], counts: countTasks([]), updatedAt: new Date().toISOString() }
}

async function mtime(path: string): Promise<string> {
  const info = await stat(path).catch(() => undefined)
  return (info?.mtime ?? new Date()).toISOString()
}

async function loadProtocol(repoPath: string, slug: string, dir: string): Promise<ProgressSnapshot | undefined> {
  try {
    const file = await readIntentFile(repoPath, slug, PROGRESS_FILE)
    return snapshot('protocol', PROGRESS_FILE, parseProgressMarkdown(file.content), await mtime(join(dir, PROGRESS_FILE)))
  } catch (err) {
    if (err instanceof IntentFileError && err.status === 404) return undefined
    return failed('protocol', PROGRESS_FILE, `Could not read ${PROGRESS_FILE}: ${(err as Error).message}`)
  }
}

async function loadBrigadev(path: string, root?: string): Promise<ProgressSnapshot> {
  try {
    const real = await resolveBrigadevDoc(path, root)
    const handle = await open(real, 'r')
    try {
      const info = await handle.stat()
      if (info.size > MAX_INTENT_FILE_BYTES) return failed('brigadev', path, 'Progress doc is larger than 1MB')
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

  if (notebook.repoPath) {
    let dir: string | undefined
    try {
      dir = intentDir(notebook.repoPath, notebook.slug)
      res.intentPath = dir
    } catch (err) {
      res.protocol = failed('protocol', PROGRESS_FILE, (err as Error).message)
    }
    if (dir) res.protocol = await loadProtocol(notebook.repoPath, notebook.slug, dir)
  }
  if (notebook.progressDoc) res.brigadev = await loadBrigadev(notebook.progressDoc, options.brigadevRoot)

  if (notebook.repoPath) {
    const taskIds = [...new Set([...(res.protocol?.tasks ?? []), ...(res.brigadev?.tasks ?? [])].map(t => t.id))]
    res.commits = await recentCommits(notebook.repoPath, { since: notebook.createdAt, taskIds })
  }
  return res
}
