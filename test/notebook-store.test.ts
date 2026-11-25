import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStorage } from 'unstorage'
import { beforeEach, describe, expect, it } from 'vitest'
import { createNotebookStore, NotebookError, slugify } from '../server/utils/notebook-store'

let store: ReturnType<typeof createNotebookStore>

beforeEach(() => {
  store = createNotebookStore(createStorage())
})

describe('slugify', () => {
  it('makes filename-safe slugs', () => {
    expect(slugify('  Checkout: Apple Pay v2!  ')).toBe('checkout-apple-pay-v2')
    expect(slugify('Ñandú über café')).toBe('nandu-uber-cafe')
    expect(slugify('../../etc')).toBe('etc')
    expect(slugify('!!!')).toBe('notebook')
  })
})

describe('notebooks', () => {
  it('creates, lists newest first, gets, and removes', async () => {
    const a = await store.create({ title: 'First' })
    const b = await store.create({ title: 'Second' })
    expect(a.slug).toBe('first')
    expect((await store.list()).map(n => n.id)).toEqual([b.id, a.id])
    expect(await store.get(a.id)).toMatchObject({ title: 'First' })

    await store.remove(a.id)
    expect(await store.get(a.id)).toBeUndefined()
  })

  it('updates the doc and title but keeps the slug stable', async () => {
    const nb = await store.create({ title: 'Draft' })
    const doc = { type: 'doc', content: [{ type: 'paragraph' }] }
    const updated = await store.update(nb.id, { title: 'Renamed', doc })
    expect(updated).toMatchObject({ title: 'Renamed', slug: 'draft', doc })
    expect(updated.updatedAt >= nb.updatedAt).toBe(true)
  })

  it('stores the markdown export of the document', async () => {
    const nb = await store.create({ title: 'Md' })
    const updated = await store.update(nb.id, { docMarkdown: '# Goal' })
    expect(updated.docMarkdown).toBe('# Goal')
    expect((await store.get(nb.id))?.docMarkdown).toBe('# Goal')
  })

  it('accepts an existing absolute directory as repoPath', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'artifactos-'))
    const nb = await store.create({ title: 'Repo', repoPath: dir })
    expect(nb.repoPath).toBe(dir)
  })

  it('rejects relative, missing, or non-directory repo paths', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'artifactos-'))
    const file = join(dir, 'file.txt')
    await writeFile(file, 'x')
    for (const repoPath of ['relative/path', join(dir, 'missing'), file]) {
      await expect(store.create({ title: 'x', repoPath })).rejects.toBeInstanceOf(NotebookError)
    }
  })

  it('rejects an empty title and unknown ids', async () => {
    await expect(store.create({ title: '  ' })).rejects.toBeInstanceOf(NotebookError)
    await expect(store.update('nope', { title: 'x' })).rejects.toThrow('Notebook not found')
  })
})

describe('progressDoc', () => {
  async function setup() {
    const base = await mkdtemp(join(tmpdir(), 'artifactos-progress-'))
    const root = join(base, '.brigadev')
    await mkdir(join(root, 'proj', 'tasks'), { recursive: true })
    const doc = join(root, 'proj', 'tasks', 'feature.md')
    await writeFile(doc, '# Feature\n')
    const outside = join(base, 'outside.md')
    await writeFile(outside, '# Outside\n')
    const s = createNotebookStore(createStorage(), { brigadevRoot: root })
    const nb = await s.create({ title: 'Progress' })
    return { base, root, doc, outside, s, nb }
  }

  it('accepts a markdown file inside the brigadev root and clears it with an empty string', async () => {
    const { doc, s, nb } = await setup()
    expect((await s.update(nb.id, { progressDoc: doc })).progressDoc).toBe(doc)
    expect((await s.update(nb.id, { progressDoc: '' })).progressDoc).toBeUndefined()
  })

  it('rejects relative, non-markdown, outside, missing and symlink-escaping paths with 400', async () => {
    const { root, outside, s, nb } = await setup()
    const txt = join(root, 'proj', 'notes.txt')
    await writeFile(txt, 'x')
    const link = join(root, 'proj', 'tasks', 'escape.md')
    await symlink(outside, link)
    const cases = [
      'proj/tasks/feature.md',
      txt,
      outside,
      join(root, 'proj', 'tasks', 'missing.md'),
      link,
      join(root, 'proj', 'tasks', '..', '..', '..', 'outside.md')
    ]
    for (const progressDoc of cases) {
      const err = await s.update(nb.id, { progressDoc }).catch(e => e)
      expect(err, progressDoc).toBeInstanceOf(NotebookError)
      expect(err.status).toBe(400)
    }
    expect((await s.get(nb.id))?.progressDoc).toBeUndefined()
  })
})

describe('stages', () => {
  const md = (text: string) => ({ doc: { type: 'doc', content: [] }, docMarkdown: text })

  it('defaults to normal risk and validates the risk level', async () => {
    const nb = await store.create({ title: 'Risk' })
    expect((await store.stages(nb.id)).risk).toBe('normal')
    expect((await store.update(nb.id, { risk: 'low' })).risk).toBe('low')
    await expect(store.update(nb.id, { risk: 'huge' as never })).rejects.toBeInstanceOf(NotebookError)
  })

  it('saves a stage with a content fingerprint that ignores line endings and outer whitespace', async () => {
    const nb = await store.create({ title: 'Fp' })
    const a = await store.saveStage(nb.id, 'research', md('# Facts\r\n\nA'))
    const b = await store.saveStage(nb.id, 'research', md('\n# Facts\n\nA\n'))
    expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(b.fingerprint).toBe(a.fingerprint)
    expect((await store.saveStage(nb.id, 'research', md('# Facts\n\nB'))).fingerprint).not.toBe(a.fingerprint)
  })

  it('approves an exact version, unlocks the next stage and invalidates it when upstream changes', async () => {
    const nb = await store.create({ title: 'Flow' })
    const research = await store.saveStage(nb.id, 'research', md('facts'))
    await expect(store.saveStage(nb.id, 'spec', md('REQ-001'))).rejects.toMatchObject({ status: 409 })

    await store.approveStage(nb.id, 'research', research.fingerprint)
    const spec = await store.saveStage(nb.id, 'spec', md('REQ-001'))
    const approvedSpec = await store.approveStage(nb.id, 'spec', spec.fingerprint)
    expect(approvedSpec.approval).toMatchObject({ fingerprint: spec.fingerprint, upstream: { research: research.fingerprint } })

    await store.saveStage(nb.id, 'research', md('new facts'))
    const states = Object.fromEntries((await store.stages(nb.id)).states.map(s => [s.key, s]))
    expect(states.research!.status).toBe('changed')
    expect(states.spec).toMatchObject({ status: 'stale', locked: true, blockedBy: 'research' })
  })

  it('refuses to approve a version the user did not see, an empty stage, or a stage outside the pipeline', async () => {
    const nb = await store.create({ title: 'Guards' })
    await store.saveStage(nb.id, 'research', md('facts'))
    await expect(store.approveStage(nb.id, 'research', 'f'.repeat(64))).rejects.toMatchObject({ status: 409 })
    await expect(store.approveStage(nb.id, 'design', 'x')).rejects.toMatchObject({ status: 409 })

    const empty = await store.saveStage(nb.id, 'research', md('   '))
    await expect(store.approveStage(nb.id, 'research', empty.fingerprint)).rejects.toMatchObject({ status: 400 })
    await expect(store.saveStage(nb.id, 'quick', md('x'))).rejects.toMatchObject({ status: 400 })
  })

  it('revokes an approval and relocks downstream stages', async () => {
    const nb = await store.create({ title: 'Revoke' })
    const r = await store.saveStage(nb.id, 'research', md('facts'))
    await store.approveStage(nb.id, 'research', r.fingerprint)
    await store.revokeStage(nb.id, 'research')
    const states = (await store.stages(nb.id)).states
    expect(states[0]).toMatchObject({ status: 'draft' })
    expect(states[1]).toMatchObject({ locked: true })
  })

  it('keeps stage documents when risk changes and removes them with the notebook', async () => {
    const nb = await store.create({ title: 'Keep' })
    await store.saveStage(nb.id, 'research', md('facts'))
    await store.update(nb.id, { risk: 'low' })
    expect((await store.stages(nb.id)).states.map(s => s.key)).toEqual(['quick'])
    await store.update(nb.id, { risk: 'high' })
    expect((await store.stages(nb.id)).states[0]!.record?.docMarkdown).toBe('facts')

    await store.remove(nb.id)
    await expect(store.stages(nb.id)).rejects.toMatchObject({ status: 404 })
    const fresh = await store.create({ title: 'Keep' })
    expect((await store.stages(fresh.id)).states[0]!.status).toBe('empty')
  })
})

describe('sources', () => {
  it('stores sources per notebook and removes them with the notebook', async () => {
    const nb = await store.create({ title: 'With sources' })
    const other = await store.create({ title: 'Other' })
    const src = await store.addSource(nb.id, { type: 'note', title: 'Idea', markdown: 'hello', meta: {} })
    await store.addSource(other.id, { type: 'note', title: 'Elsewhere', markdown: 'x', meta: {} })

    expect((await store.listSources(nb.id)).map(s => s.title)).toEqual(['Idea'])
    expect(await store.updateSource(nb.id, src.id, { summary: 'sum' })).toMatchObject({ summary: 'sum', markdown: 'hello' })

    await store.remove(nb.id)
    expect(await store.listSources(nb.id)).toEqual([])
    expect(await store.listSources(other.id)).toHaveLength(1)
  })

  it('refuses sources for an unknown notebook', async () => {
    await expect(store.addSource('nope', { type: 'note', title: 't', markdown: '', meta: {} })).rejects.toThrow('Notebook not found')
  })
})

describe('stage chat threads', () => {
  const msg = (n: number, role: 'user' | 'assistant' = 'user') => ({ id: `m${n}`, role, content: `c${n}`, at: '2026-11-13T00:00:00.000Z' })

  it('appends in order per notebook and stage, and clears one thread', async () => {
    const nb = await store.create({ title: 'Chat' })
    expect(await store.chatMessages(nb.id, 'spec')).toEqual([])
    await store.appendChatMessage(nb.id, 'spec', msg(1))
    expect((await store.appendChatMessage(nb.id, 'spec', msg(2, 'assistant'))).map(m => m.id)).toEqual(['m1', 'm2'])
    await store.appendChatMessage(nb.id, 'design', msg(3))

    await store.clearChat(nb.id, 'spec')
    expect(await store.chatMessages(nb.id, 'spec')).toEqual([])
    expect((await store.chatMessages(nb.id, 'design')).map(m => m.id)).toEqual(['m3'])
  })

  it('keeps the newest 200 messages', async () => {
    const nb = await store.create({ title: 'Long chat' })
    for (let i = 0; i < 205; i++) await store.appendChatMessage(nb.id, 'spec', msg(i))
    const messages = await store.chatMessages(nb.id, 'spec')
    expect(messages).toHaveLength(200)
    expect(messages[0]!.id).toBe('m5')
    expect(messages.at(-1)!.id).toBe('m204')
  })

  it('removes the threads with the notebook', async () => {
    const nb = await store.create({ title: 'Gone' })
    const other = await store.create({ title: 'Stays' })
    await store.appendChatMessage(nb.id, 'spec', msg(1))
    await store.appendChatMessage(nb.id, 'research', msg(2))
    await store.appendChatMessage(other.id, 'spec', msg(3))

    await store.remove(nb.id)
    expect(await store.chatMessages(nb.id, 'spec')).toEqual([])
    expect(await store.chatMessages(nb.id, 'research')).toEqual([])
    expect(await store.chatMessages(other.id, 'spec')).toHaveLength(1)
  })
})
