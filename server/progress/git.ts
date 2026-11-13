import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import type { ProgressCommit } from '../../shared/types/progress'

const run = promisify(execFile)

export interface RecentCommitsOptions {
  /** Anything `git log --since` accepts (ISO date). */
  since?: string
  limit?: number
  /** Task ids to look for in commit subjects (whole words). */
  taskIds: string[]
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Recent commits of `repoPath` (no shell, 5s timeout); `[]` when it is not a git repo or git fails. */
export async function recentCommits(repoPath: string, { since, limit = 20, taskIds }: RecentCommitsOptions): Promise<ProgressCommit[]> {
  if (!isAbsolute(repoPath)) return []
  const max = Math.max(1, Math.min(200, Math.floor(limit) || 20))
  let stdout: string
  try {
    ({ stdout } = await run('git', [
      '-C', repoPath, 'log', `--max-count=${max}`, '--pretty=format:%H%x1f%h%x1f%an%x1f%aI%x1f%s',
      ...(since ? [`--since=${since}`] : [])
    ], { timeout: 5000, maxBuffer: 1024 * 1024, encoding: 'utf8' }))
  } catch {
    return []
  }

  const matchers = taskIds.map(id => [id, new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(id)}(?![A-Za-z0-9_])`)] as const)
  return stdout.split('\n').filter(Boolean).flatMap((line) => {
    const [hash, short, author, date, subject = ''] = line.split('\x1f')
    if (!hash || !short) return []
    return [{
      hash,
      short,
      author: author ?? '',
      date: date ?? '',
      subject,
      taskIds: matchers.filter(([, re]) => re.test(subject)).map(([id]) => id)
    }]
  })
}
