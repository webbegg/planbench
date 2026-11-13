import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Notebook } from '../../shared/types/notebook'
import { loadProgress } from '../../server/progress/load'
import { renderProgressTemplate } from '../../server/progress/protocol'

async function setup() {
  const base = await mkdtemp(join(tmpdir(), 'artifactos-load-'))
  const repo = join(base, 'repo')
  const root = join(base, '.brigadev')
  await mkdir(join(repo, 'intent', 'feature'), { recursive: true })
  await mkdir(join(root, 'p', 'tasks'), { recursive: true })
  const notebook: Notebook = {
    id: 'nb', title: 'Feature', slug: 'feature', repoPath: repo,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
  }
  return { base, repo, root, notebook }
}

describe('loadProgress', () => {
  it('returns no snapshots when nothing is set up yet', async () => {
    const { root, notebook, repo } = await setup()
    const res = await loadProgress(notebook, { brigadevRoot: root })
    expect(res.protocol).toBeUndefined()
    expect(res.brigadev).toBeUndefined()
    expect(res.commits).toEqual([])
    expect(res.intentPath).toBe(join(repo, 'intent', 'feature'))
  })

  it('reads progress.md from the intent folder', async () => {
    const { root, notebook, repo } = await setup()
    await writeFile(join(repo, 'intent', 'feature', 'progress.md'), renderProgressTemplate('Feature'))
    const res = await loadProgress(notebook, { brigadevRoot: root })
    expect(res.protocol).toMatchObject({ source: 'protocol', path: 'progress.md', title: 'Feature', counts: { pending: 1 } })
    expect(Number.isNaN(Date.parse(res.protocol!.updatedAt))).toBe(false)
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
