import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { recentCommits } from '../../server/progress/git'

const hasGit = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Ada',
  GIT_AUTHOR_EMAIL: 'ada@example.test',
  GIT_COMMITTER_NAME: 'Ada',
  GIT_COMMITTER_EMAIL: 'ada@example.test',
  GIT_CONFIG_NOSYSTEM: '1',
  HOME: tmpdir()
}

describe.skipIf(!hasGit)('recentCommits', () => {
  let repo: string

  beforeAll(async () => {
    repo = await mkdtemp(join(tmpdir(), 'artifactos-git-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { env, stdio: 'ignore' })
    git('init', '-q')
    const subjects = ['chore: setup', 'feat: T1 add button', 'fix: T12 and T3 | edge', 'docs: mention T30x and ST3']
    for (const [i, subject] of subjects.entries()) {
      await writeFile(join(repo, `f${i}.txt`), String(i))
      git('add', '.')
      git('commit', '-q', '--no-gpg-sign', '-m', subject)
    }
  })

  it('lists commits newest first with their metadata', async () => {
    const commits = await recentCommits(repo, { taskIds: [] })
    expect(commits.map(c => c.subject)).toEqual(['docs: mention T30x and ST3', 'fix: T12 and T3 | edge', 'feat: T1 add button', 'chore: setup'])
    expect(commits[0]!.hash).toMatch(/^[0-9a-f]{40}$/)
    expect(commits[0]!.hash.startsWith(commits[0]!.short)).toBe(true)
    expect(commits[0]!.author).toBe('Ada')
    expect(Number.isNaN(Date.parse(commits[0]!.date))).toBe(false)
  })

  it('tags commits with task ids mentioned as whole words', async () => {
    const commits = await recentCommits(repo, { taskIds: ['T1', 'T3', 'T12', 'T30'] })
    expect(commits.map(c => c.taskIds)).toEqual([[], ['T3', 'T12'], ['T1'], []])
  })

  it('honours limit and since', async () => {
    expect(await recentCommits(repo, { limit: 2, taskIds: [] })).toHaveLength(2)
    expect(await recentCommits(repo, { since: '2090-01-01T00:00:00Z', taskIds: [] })).toEqual([])
  })

  it('returns [] outside a git repository', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'artifactos-nogit-'))
    expect(await recentCommits(dir, { taskIds: [] })).toEqual([])
  })
})
