import { mkdir, mkdtemp, readdir, readFile, rm, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createStorage, type Storage } from 'unstorage'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createNotebookStore, NotebookError } from '../server/utils/notebook-store'

let storage: Storage
let store: ReturnType<typeof createNotebookStore>
let repo: string
const at = (...p: string[]) => join(repo, '.scratch', ...p)
const read = (...p: string[]) => readFile(at(...p), 'utf8')
const md = (text: string) => ({ doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, docMarkdown: text })

beforeEach(async () => {
  storage = createStorage()
  store = createNotebookStore(storage)
  repo = await mkdtemp(join(tmpdir(), 'nb-projects-'))
})
afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
})

describe('projects', () => {
  it('registers a repo once, named after its folder by default', async () => {
    const project = await store.createProject({ repoPath: repo })
    expect(project).toMatchObject({ name: basename(repo), repoPath: repo })
    expect(await store.listProjects()).toEqual([project])
    await expect(store.createProject({ repoPath: repo })).rejects.toMatchObject({ status: 409 })
    await expect(store.createProject({ repoPath: 'relative' })).rejects.toBeInstanceOf(NotebookError)
  })

  it('removing a project forgets its notebooks but leaves the files', async () => {
    const project = await store.createProject({ repoPath: repo, name: 'Shop' })
    const nb = await store.create({ title: 'Pay', projectId: project.id })
    await store.removeProject(project.id)
    expect(await store.get(nb.id)).toBeUndefined()
    expect(await store.listProjects()).toEqual([])
    expect(await readdir(at())).toEqual(['pay'])
  })
})

describe('adding a local folder', () => {
  const gitInit = async (path: string) => {
    await mkdir(join(path, '.git'), { recursive: true })
    await writeFile(join(path, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  }

  it('adds a repository root, and opens the existing project instead of failing on a duplicate', async () => {
    await gitInit(repo)
    const first = await store.addLocalProject({ repoPath: `${repo}/` })
    expect(first).toMatchObject({ existed: false, project: { repoPath: repo } })
    expect(await store.addLocalProject({ repoPath: repo })).toEqual({ existed: true, project: first.project })
  })

  it('registers a folder once when it is added twice at the same moment (advisory)', async () => {
    await gitInit(repo)
    const [a, b] = await Promise.all([store.addLocalProject({ repoPath: repo }), store.addLocalProject({ repoPath: repo })])
    expect([a.existed, b.existed].sort()).toEqual([false, true])
    expect(a.project.id).toBe(b.project.id)
    expect((await store.listProjects()).filter(p => p.repoPath === repo)).toHaveLength(1)
  })

  it('refuses plain folders unless asked to initialize git there', async () => {
    const inits: string[] = []
    const local = createNotebookStore(storage, { initRepo: async (path) => {
      inits.push(path)
      await gitInit(path)
    } })
    await expect(local.addLocalProject({ repoPath: repo })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/not a git repository/i) })
    expect(await local.addLocalProject({ repoPath: repo, init: true })).toMatchObject({ existed: false })
    expect(inits).toEqual([repo])
  })

  it('points a subfolder at its repository root, and refuses missing paths', async () => {
    await gitInit(repo)
    await mkdir(join(repo, 'pkg'))
    await expect(store.addLocalProject({ repoPath: join(repo, 'pkg') })).rejects.toMatchObject({ message: expect.stringContaining(repo) })
    await expect(store.addLocalProject({ repoPath: join(repo, 'nope') })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/not found/i) })
  })
})

describe('projects cloned from a remote', () => {
  it('clones under the clone root, records the remote, and reuses the clone for the same URL', async () => {
    const cloneRoot = join(repo, 'clones')
    const cloned: string[] = []
    const cloner = createNotebookStore(storage, {
      cloneRoot,
      cloneRepo: async (remote, dest) => {
        cloned.push(remote.url)
        await mkdir(dest, { recursive: true })
        return { dest, reused: false }
      }
    })
    const project = await cloner.cloneProject({ remoteUrl: 'https://github.com/acme/shop.git' })
    expect(project).toMatchObject({ name: 'shop', repoPath: join(cloneRoot, 'github.com', 'acme', 'shop'), remoteUrl: 'https://github.com/acme/shop.git' })
    await expect(cloner.cloneProject({ remoteUrl: 'https://github.com/acme/shop.git' })).rejects.toMatchObject({ status: 409 })
    expect(cloned).toHaveLength(1)
    await expect(cloner.cloneProject({ remoteUrl: 'file:///etc' })).rejects.toBeInstanceOf(NotebookError)
  })

  it('plans a clone: shorthand accepted, destination shown, an existing project found', async () => {
    const cloneRoot = join(repo, 'clones')
    const cloner = createNotebookStore(storage, {
      cloneRoot,
      cloneRepo: async (_remote, dest) => {
        await mkdir(dest, { recursive: true })
        return { dest, reused: false }
      }
    })
    const plan = await cloner.planClone('acme/shop')
    expect(plan).toMatchObject({ remoteUrl: 'https://github.com/acme/shop.git', name: 'shop', dest: join(cloneRoot, 'github.com', 'acme', 'shop') })
    expect(plan.project).toBeUndefined()
    const project = await cloner.cloneProject({ remoteUrl: 'https://github.com/acme/shop/tree/main' })
    expect((await cloner.planClone('git@github.com:acme/shop.git')).project).toEqual(project)
    await expect(cloner.planClone('file:///etc')).rejects.toBeInstanceOf(NotebookError)
  })
})

describe('notebooks in a project', () => {
  async function setup() {
    const project = await store.createProject({ repoPath: repo })
    const nb = await store.create({ title: 'Apple Pay checkout', projectId: project.id, brief: 'Buyers pay with Apple Pay.' })
    return { project, nb }
  }

  it('creates the plan as .scratch/<slug>/ and reads it back', async () => {
    const { project, nb } = await setup()
    expect(nb).toMatchObject({ slug: 'apple-pay-checkout', projectId: project.id, repoPath: repo, risk: 'normal', title: 'Apple Pay checkout' })
    expect(nb.docMarkdown).toContain('## Destination\n\nBuyers pay with Apple Pay.')
    expect(JSON.parse(await read('apple-pay-checkout', 'state.json')).id).toBe(nb.id)
    const again = await store.create({ title: 'Apple Pay checkout', projectId: project.id })
    expect(again.slug).toBe('apple-pay-checkout-2')
    await expect(store.create({ title: 'x', projectId: 'nope' })).rejects.toMatchObject({ status: 404 })
  })

  it('saves the Brief to map.md and keeps the editor JSON only while the file is unchanged', async () => {
    const { nb } = await setup()
    const brief = md('## Destination\n\nShip it.')
    const saved = await store.update(nb.id, brief)
    expect(saved.doc).toEqual(brief.doc)
    expect(await read(nb.slug, 'map.md')).toBe('# Map: Apple Pay checkout\n\nLabel: wayfinder:map\n\n## Destination\n\nShip it.\n')
    await writeFile(at(nb.slug, 'map.md'), '# Map: Apple Pay checkout\n\n## Destination\n\nEdited in git.\n')
    const fresh = await store.get(nb.id)
    expect(fresh?.doc).toBeUndefined()
    expect(fresh?.docMarkdown).toBe('## Destination\n\nEdited in git.\n')
  })

  it('stores title in map.md and risk in state.json, and refuses another repo', async () => {
    const { nb } = await setup()
    await store.update(nb.id, { title: 'Apple Pay', risk: 'high' })
    expect((await read(nb.slug, 'map.md')).startsWith('# Map: Apple Pay\n')).toBe(true)
    expect(JSON.parse(await read(nb.slug, 'state.json')).risk).toBe('high')
    expect(await store.get(nb.id)).toMatchObject({ title: 'Apple Pay', risk: 'high', slug: nb.slug })
    await expect(store.update(nb.id, { repoPath: tmpdir() })).rejects.toMatchObject({ status: 400 })
  })

  it('runs the stage rules on the files: approvals in state.json, edits in git invalidate them', async () => {
    const { nb } = await setup()
    const research = await store.saveStage(nb.id, 'research', md('facts'))
    expect(await read(nb.slug, 'research', 'README.md')).toContain('\nfacts\n')
    await expect(store.saveStage(nb.id, 'spec', md('REQ'))).rejects.toMatchObject({ status: 409 })
    await store.approveStage(nb.id, 'research', research.fingerprint)
    const spec = await store.saveStage(nb.id, 'spec', md('REQ'))
    await store.approveStage(nb.id, 'spec', spec.fingerprint)
    let states = (await store.stages(nb.id)).states
    expect(states.map(s => s.status)).toEqual(['approved', 'approved', 'empty', 'empty'])
    expect(states[0]!.record?.doc).toEqual(md('facts').doc)
    expect(Object.keys(JSON.parse(await read(nb.slug, 'state.json')).approvals)).toEqual(['research', 'spec'])

    await writeFile(at(nb.slug, 'research', 'README.md'), '# Research: x\n\nfacts changed in git\n')
    states = (await store.stages(nb.id)).states
    expect(states[0]).toMatchObject({ status: 'changed' })
    expect(states[0]!.record?.doc).toBeUndefined()
    expect(states[1]).toMatchObject({ status: 'stale', locked: true })

    await store.revokeStage(nb.id, 'spec')
    expect(Object.keys(JSON.parse(await read(nb.slug, 'state.json')).approvals)).toEqual(['research'])
  })

  it('keeps sources as files', async () => {
    const { nb } = await setup()
    const src = await store.addSource(nb.id, { type: 'note', title: 'Call', markdown: 'hello', meta: {} })
    expect(await readdir(at(nb.slug, 'sources'))).toEqual([`${src.id}.md`])
    expect(await store.updateSource(nb.id, src.id, { summary: 'sum' })).toMatchObject({ summary: 'sum', markdown: 'hello' })
    expect(await store.listSources(nb.id)).toEqual([{ ...src, summary: 'sum' }])
    expect(await store.getSource(nb.id, src.id)).toMatchObject({ summary: 'sum' })
    await store.removeSource(nb.id, src.id)
    expect(await store.listSources(nb.id)).toEqual([])
  })

  it('removing a notebook archives its folder under .scratch/.archived and drops its chat', async () => {
    const { nb } = await setup()
    await store.appendChatMessage(nb.id, 'research', { id: 'm', role: 'user', content: 'c', at: '2026-11-25T00:00:00.000Z' })
    await store.remove(nb.id)
    expect(await readdir(at())).toEqual(['.archived'])
    expect((await readdir(at('.archived')))[0]).toMatch(/^apple-pay-checkout-\d{8}T\d{6}Z$/)
    expect(await store.get(nb.id)).toBeUndefined()
    expect(await store.chatMessages(nb.id, 'research')).toEqual([])
  })

  it('reports a plan folder that disappeared (e.g. another git branch) as 404', async () => {
    const { nb } = await setup()
    await rm(at(nb.slug), { recursive: true })
    await expect(store.require(nb.id)).rejects.toMatchObject({ status: 404 })
    expect((await store.list()).find(n => n.id === nb.id)).toMatchObject({ title: 'Apple Pay checkout' })
  })
})

describe('syncing a project with .scratch', () => {
  it('lists folders made by the skills without writing to them, and follows a renamed folder', async () => {
    await mkdir(at('herdr-look'), { recursive: true })
    await writeFile(at('herdr-look', 'map.md'), '# Map: herdr look\n\n## Destination\n\nx\n')
    const project = await store.createProject({ repoPath: repo })
    const mine = await store.create({ title: 'Mine', projectId: project.id })

    let notebooks = await store.syncProject(project.id)
    expect(notebooks.map(n => n.title).sort()).toEqual(['Mine', 'herdr look'])
    expect(await readdir(at('herdr-look'))).toEqual(['map.md'])
    const imported = notebooks.find(n => n.slug === 'herdr-look')!
    expect((await store.require(imported.id)).docMarkdown).toBe('## Destination\n\nx\n')
    expect((await store.syncProject(project.id)).find(n => n.slug === 'herdr-look')!.id).toBe(imported.id)

    await rename(at('mine'), at('mine-renamed'))
    notebooks = await store.syncProject(project.id)
    expect(notebooks.find(n => n.id === mine.id)?.slug).toBe('mine-renamed')
    expect(notebooks).toHaveLength(2)
  })
})

describe('adopting notebooks made before projects', () => {
  it('copies repo-attached notebooks into .scratch once, keeping approvals valid and the old data', async () => {
    const legacy = await store.create({ title: 'Old plan', repoPath: repo })
    await store.update(legacy.id, md('the brief'))
    const r = await store.saveStage(legacy.id, 'research', md('facts'))
    await store.approveStage(legacy.id, 'research', r.fingerprint)
    await store.saveStage(legacy.id, 'spec', md('REQ'))
    const src = await store.addSource(legacy.id, { type: 'note', title: 'N', markdown: 'n', meta: {} })
    const loose = await store.create({ title: 'No repo' })
    const gone = await store.create({ title: 'Gone repo', repoPath: await mkdtemp(join(tmpdir(), 'nb-gone-')) })
    await rm(gone.repoPath!, { recursive: true })

    expect(await store.adoptLegacyNotebooks()).toEqual({ adopted: [legacy.id], skipped: [gone.id] })
    const project = (await store.listProjects())[0]!
    expect(project.repoPath).toBe(repo)
    const nb = await store.require(legacy.id)
    expect(nb).toMatchObject({ projectId: project.id, slug: 'old-plan', docMarkdown: 'the brief\n', doc: md('the brief').doc })
    const states = (await store.stages(legacy.id)).states
    expect(states.map(s => s.status)).toEqual(['approved', 'draft', 'empty', 'empty'])
    expect(await store.listSources(legacy.id)).toEqual([{ ...src }])
    expect(await read('old-plan', 'spec.md')).toContain('REQ')
    expect(await storage.getItem(`stages:${legacy.id}:research`)).toBeTruthy()
    expect((await store.require(loose.id)).projectId).toBeUndefined()

    expect(await store.adoptLegacyNotebooks()).toEqual({ adopted: [], skipped: [gone.id] })
    expect(await readdir(at())).toEqual(['old-plan'])
  })
})

describe('triage', () => {
  const assessment = {
    verdict: 'needs-info' as const, risk: 'high' as const, summary: 's', reasons: [], touchedAreas: [], fog: [],
    gaps: [{ type: 'grilling' as const, title: 'Limits', question: 'Max amount?', why: 'w', blocking: true }]
  }

  it('gives triage the intake and repo, stores its result, and marks it stale when the intake changes', async () => {
    const project = await store.createProject({ repoPath: repo })
    const nb = await store.create({ title: 'Pay', projectId: project.id, brief: 'Pay with Apple Pay.' })
    const input = await store.triageInput(nb.id)
    expect(input).toMatchObject({ repoPath: repo, title: 'Pay', issues: [] })
    expect(input.briefMarkdown).toContain('Pay with Apple Pay.')
    expect(await store.triage(nb.id)).toEqual({ stale: false })

    const record = await store.saveTriage(nb.id, assessment)
    expect(record.gaps[0]!.issue).toBe('issues/01-limits.md')
    expect(await store.triage(nb.id)).toEqual({ triage: record, stale: false })
    expect((await store.require(nb.id)).risk).toBe('normal')
    expect((await store.triageInput(nb.id)).issues.map(i => i.file)).toEqual(['issues/01-limits.md'])

    const brief = (await store.require(nb.id)).docMarkdown!
    await store.update(nb.id, { docMarkdown: brief.replace('Apple Pay', 'Google Pay') })
    expect((await store.triage(nb.id)).stale).toBe(true)
  })

  it('marks triage stale when the Brief changes while it runs (advisory)', async () => {
    const project = await store.createProject({ repoPath: repo })
    const nb = await store.create({ title: 'Pay', projectId: project.id, brief: 'Pay with Apple Pay.' })
    const input = await store.triageInput(nb.id)
    // The user edits the Brief while the agent is still reading the old one
    const brief = (await store.require(nb.id)).docMarkdown!
    await store.update(nb.id, { docMarkdown: brief.replace('Apple Pay', 'Google Pay') })
    await store.saveTriage(nb.id, assessment, input.inputFingerprint)
    expect((await store.triage(nb.id)).stale).toBe(true)
  })

  it('lists the tickets and answers them through the notebook', async () => {
    const project = await store.createProject({ repoPath: repo })
    const nb = await store.create({ title: 'Pay', projectId: project.id, brief: 'Pay with Apple Pay.' })
    await store.saveTriage(nb.id, assessment)
    expect(await store.issues(nb.id)).toMatchObject([{ file: 'issues/01-limits.md', status: 'open', blocking: true, question: 'Max amount?' }])
    const issue = await store.answerIssue(nb.id, 'issues/01-limits.md', '1000 EUR')
    expect(issue).toMatchObject({ status: 'resolved', answer: '1000 EUR' })
    expect((await store.require(nb.id)).docMarkdown).toContain('- [Limits](issues/01-limits.md): 1000 EUR')
    expect((await store.triage(nb.id)).stale).toBe(false)
  })

  it('writes found questions as tickets and defers a non-blocking one through the notebook', async () => {
    const project = await store.createProject({ repoPath: repo })
    const nb = await store.create({ title: 'Pay', projectId: project.id, brief: 'Pay with Apple Pay.' })
    const [issue] = await store.saveFoundQuestions(nb.id, [{ type: 'grilling', title: 'Wallets', question: 'Which wallets?', why: 'Scope', blocking: false, options: [{ label: 'Apple', consequence: 'iOS' }, { label: 'Both', consequence: 'all' }], recommendedOption: 1 }])
    expect(issue).toMatchObject({ file: 'issues/01-wallets.md', source: 'questions', recommended: 'B' })
    const deferred = await store.deferIssue(nb.id, 'issues/01-wallets.md', 'Both — all')
    expect(deferred).toMatchObject({ status: 'deferred', assumption: 'Both — all' })
    expect((await store.require(nb.id)).docMarkdown).toContain('Assumed: Both — all (decide later)')
    // Notebooks outside a project have no ticket files
    const loose = await store.create({ title: 'Loose' })
    await expect(store.saveFoundQuestions(loose.id, [])).rejects.toThrow(/into a project/)
  })

  it('splits the approved plan into task tickets', async () => {
    const project = await store.createProject({ repoPath: repo })
    const nb = await store.create({ title: 'Pay', projectId: project.id })
    await store.update(nb.id, { risk: 'low' })
    const plan = '## Tasks\n\n- **T1:** Rename the button. Done when: it reads Pay.\n- **T2:** Update docs. Depends on: T1.\n'
    const quick = await store.saveStage(nb.id, 'quick', md(plan))
    await expect(store.createTasks(nb.id)).rejects.toMatchObject({ status: 409, message: 'Approve the Quick plan first' })

    await store.approveStage(nb.id, 'quick', quick.fingerprint)
    const result = await store.createTasks(nb.id)
    expect(result).toMatchObject({ created: 2, kept: 0, removed: 0 })
    expect(result.issues.map(i => [i.file, i.task, i.blockedBy])).toEqual([
      ['issues/01-rename-the-button.md', 'T1', []],
      ['issues/02-update-docs.md', 'T2', [1]]
    ])
    expect(await read('pay', 'issues', '01-rename-the-button.md')).toContain('Type: task\nStatus: open\nTask: T1')

    // Re-running is idempotent; a started ticket is kept as it is
    await writeFile(at('pay', 'issues', '01-rename-the-button.md'), (await read('pay', 'issues', '01-rename-the-button.md')).replace('Status: open', 'Status: in-progress'))
    expect(await store.createTasks(nb.id)).toMatchObject({ created: 1, kept: 1, removed: 1 })
    expect(await readdir(at('pay', 'issues'))).toEqual(['01-rename-the-button.md', '02-update-docs.md'])

    // A note added to an open ticket is never overwritten (B1)
    const noted = `${await read('pay', 'issues', '02-update-docs.md')}\nPerson note: README and CHANGELOG.\n`
    await writeFile(at('pay', 'issues', '02-update-docs.md'), noted)
    expect(await store.createTasks(nb.id)).toMatchObject({ created: 0, kept: 2, removed: 0 })
    expect(await read('pay', 'issues', '02-update-docs.md')).toBe(noted)
  })

  it('refuses a plan without tasks', async () => {
    const project = await store.createProject({ repoPath: repo })
    const nb = await store.create({ title: 'Pay', projectId: project.id })
    await store.update(nb.id, { risk: 'low' })
    const quick = await store.saveStage(nb.id, 'quick', md('## Tasks\n\n- **T1:** Done when:\n'))
    await store.approveStage(nb.id, 'quick', quick.fingerprint)
    await expect(store.createTasks(nb.id)).rejects.toMatchObject({ status: 422 })
  })

  it('needs a project', async () => {
    const nb = await store.create({ title: 'Loose' })
    expect(await store.issues(nb.id)).toEqual([])
    await expect(store.createTasks(nb.id)).rejects.toMatchObject({ status: 400 })
    await expect(store.answerIssue(nb.id, 'issues/01-x.md', 'a')).rejects.toMatchObject({ status: 400 })
    await expect(store.triageInput(nb.id)).rejects.toMatchObject({ status: 400 })
    expect(await store.triage(nb.id)).toEqual({ stale: false })
  })
})
