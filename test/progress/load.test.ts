import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Notebook } from '../../shared/types/notebook'
import { loadProgress, ticketTasks } from '../../server/progress/load'
import { parseIssue } from '../../server/scratch/issues'

async function setup() {
  const base = await mkdtemp(join(tmpdir(), 'artifactos-load-'))
  const repo = join(base, 'repo')
  const root = join(base, '.brigadev')
  await mkdir(join(repo, '.scratch', 'feature', 'issues'), { recursive: true })
  await mkdir(join(root, 'p', 'tasks'), { recursive: true })
  const notebook: Notebook = {
    id: 'nb', title: 'Feature', slug: 'feature', repoPath: repo, projectId: 'p1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
  }
  return { base, repo, root, notebook }
}

const ticket = (n: number, task: string, status: string, extra = '') =>
  parseIssue(`issues/0${n}-t.md`, `# ${task}: Do ${task}\n\nType: task\nStatus: ${status}\nTask: ${task}\n${extra}`)

describe('ticketTasks', () => {
  it('maps each task ticket status to a progress status and notes unfinished blockers', () => {
    const issues = [
      ticket(1, 'T1', 'in-progress'),
      ticket(2, 'T2', 'open', 'Blocked by: 01\n'),
      ticket(3, 'T3', 'resolved'),
      ticket(4, 'T4', 'wontfix'),
      ticket(5, 'T5', 'blocked'),
      ticket(6, 'T6', 'someday'),
      parseIssue('issues/07-q.md', '# Limits\n\nType: grilling\nStatus: open\n')
    ]
    const { tasks, warnings } = ticketTasks(issues)
    expect(tasks.map(t => [t.id, t.status])).toEqual([
      ['T1', 'in_progress'], ['T2', 'pending'], ['T3', 'done'], ['T4', 'dropped'], ['T5', 'blocked'], ['T6', 'pending']
    ])
    expect(tasks[1]).toMatchObject({ title: 'Do T2', evidence: 'issues/02-t.md', note: 'Waiting on #01' })
    expect(warnings).toEqual(['issues/06-t.md: unknown status "someday"'])
  })

  it('reads a hand-written Task: field with regex characters', () => {
    const issue = parseIssue('issues/01-x.md', '# T1) First\n\nType: task\nStatus: open\nTask: T1)\n')
    expect(ticketTasks([issue]).tasks[0]).toMatchObject({ id: 'T1)', title: 'T1) First' })
  })
})

describe('loadProgress', () => {
  it('returns no snapshots when nothing is set up yet', async () => {
    const { root, notebook, repo } = await setup()
    const res = await loadProgress(notebook, { brigadevRoot: root, issues: [] })
    expect(res.tickets).toBeUndefined()
    expect(res.brigadev).toBeUndefined()
    expect(res.commits).toEqual([])
    expect(res.ticketsPath).toBe(join(repo, '.scratch', 'feature', 'issues'))
  })

  it('reads the task tickets of the plan', async () => {
    const { root, notebook, repo } = await setup()
    await writeFile(join(repo, '.scratch', 'feature', 'issues', '01-t.md'), 'x')
    const res = await loadProgress(notebook, { brigadevRoot: root, issues: [ticket(1, 'T1', 'done')] })
    expect(res.tickets).toMatchObject({ source: 'tickets', path: '.scratch/feature/issues/', counts: { done: 1 } })
    expect(Number.isNaN(Date.parse(res.tickets!.updatedAt))).toBe(false)
  })

  it('reads the brigadev doc inside the root', async () => {
    const { root, notebook } = await setup()
    const doc = join(root, 'p', 'tasks', 'f.md')
    await writeFile(doc, '# F\n\n## Tasks\n- T1 [S1] inline: x. Status: done (abc)\n')
    const res = await loadProgress({ ...notebook, progressDoc: doc }, { brigadevRoot: root })
    expect(res.brigadev).toMatchObject({ source: 'brigadev', path: doc, title: 'F', counts: { done: 1 } })
  })

  it('turns a brigadev doc outside the root into a warning instead of throwing', async () => {
    const { base, root, notebook } = await setup()
    const doc = join(base, 'elsewhere.md')
    await writeFile(doc, '# Nope\n')
    const res = await loadProgress({ ...notebook, progressDoc: doc }, { brigadevRoot: root })
    expect(res.brigadev).toMatchObject({ source: 'brigadev', path: doc, tasks: [] })
    expect(res.brigadev!.warnings[0]).toMatch(/inside/)
  })
})
