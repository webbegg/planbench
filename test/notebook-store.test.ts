import { mkdtemp, writeFile } from 'node:fs/promises'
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
