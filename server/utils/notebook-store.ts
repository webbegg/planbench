import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { isAbsolute, normalize } from 'node:path'
import type { Storage } from 'unstorage'
import type { Notebook, Source } from '../../shared/types/notebook'
import { defaultBrigadevRoot, ProgressDocError, resolveBrigadevDoc } from '../progress/brigadev'

/** Validation or lookup failure the API turns into a 4xx. */
export class NotebookError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export function slugify(input: string): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
  return slug || 'notebook'
}

async function validateRepoPath(repoPath: string | undefined): Promise<string | undefined> {
  if (repoPath === undefined || repoPath === '') return undefined
  if (!isAbsolute(repoPath)) throw new NotebookError('repoPath must be an absolute path')
  const normalized = normalize(repoPath)
  const info = await stat(normalized).catch(() => undefined)
  if (!info?.isDirectory()) throw new NotebookError('repoPath must be an existing directory')
  return normalized
}

/** `progressDoc`: an existing `.md` inside the brigadev root (symlinks resolved); '' clears it. */
async function validateProgressDoc(path: string | undefined, root: string): Promise<string | undefined> {
  if (path === undefined || path === '') return undefined
  try {
    await resolveBrigadevDoc(path, root)
  } catch (err) {
    if (err instanceof ProgressDocError) throw new NotebookError(err.message)
    throw err
  }
  return normalize(path)
}

function validateTitle(title: unknown): string {
  if (typeof title !== 'string' || !title.trim()) throw new NotebookError('title is required')
  return title.trim().slice(0, 200)
}

export type NotebookInput = Pick<Notebook, 'title'> & Partial<Pick<Notebook, 'repoPath'>>
export type NotebookPatch = Partial<Pick<Notebook, 'title' | 'repoPath' | 'progressDoc' | 'doc' | 'docMarkdown'>>
export type SourceInput = Omit<Source, 'id' | 'notebookId' | 'fetchedAt'> & { fetchedAt?: string }
export type SourcePatch = Partial<Omit<Source, 'id' | 'notebookId'>>

/**
 * Notebook persistence behind a small interface so the local fs driver can be
 * swapped for a hosted backend later. Keys: `notebooks:<id>`, `sources:<notebookId>:<id>`.
 */
export interface NotebookStoreOptions {
  /** Folder `progressDoc` must live in (default `~/.brigadev`). */
  brigadevRoot?: string
}

export function createNotebookStore(storage: Storage, options: NotebookStoreOptions = {}) {
  const brigadevRoot = options.brigadevRoot || defaultBrigadevRoot()
  const nbKey = (id: string) => `notebooks:${id}`
  const srcPrefix = (notebookId: string) => `sources:${notebookId}`
  const srcKey = (notebookId: string, id: string) => `${srcPrefix(notebookId)}:${id}`

  async function get(id: string) {
    return (await storage.getItem<Notebook>(nbKey(id))) ?? undefined
  }

  async function require(id: string) {
    const nb = await get(id)
    if (!nb) throw new NotebookError('Notebook not found', 404)
    return nb
  }

  async function list() {
    const keys = await storage.getKeys('notebooks')
    const items = await Promise.all(keys.map(k => storage.getItem<Notebook>(k)))
    return items
      .filter((n): n is Notebook => !!n)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  }

  async function create(input: NotebookInput) {
    const title = validateTitle(input.title)
    const now = new Date().toISOString()
    const nb: Notebook = {
      id: randomUUID(),
      title,
      slug: slugify(title),
      repoPath: await validateRepoPath(input.repoPath),
      createdAt: now,
      updatedAt: now
    }
    // Keep creation order strict even within the same millisecond
    const latest = (await list())[0]
    if (latest && latest.createdAt >= nb.createdAt) {
      nb.createdAt = nb.updatedAt = new Date(Date.parse(latest.createdAt) + 1).toISOString()
    }
    await storage.setItem(nbKey(nb.id), nb)
    return nb
  }

  async function update(id: string, patch: NotebookPatch) {
    const nb = await require(id)
    const next: Notebook = {
      ...nb,
      ...(patch.title !== undefined && { title: validateTitle(patch.title) }),
      ...(patch.repoPath !== undefined && { repoPath: await validateRepoPath(patch.repoPath) }),
      ...(patch.progressDoc !== undefined && { progressDoc: await validateProgressDoc(patch.progressDoc, brigadevRoot) }),
      ...(patch.doc !== undefined && { doc: patch.doc }),
      ...(patch.docMarkdown !== undefined && { docMarkdown: patch.docMarkdown }),
      updatedAt: new Date().toISOString()
    }
    await storage.setItem(nbKey(id), next)
    return next
  }

  async function remove(id: string) {
    const keys = await storage.getKeys(srcPrefix(id))
    await Promise.all(keys.map(k => storage.removeItem(k)))
    await storage.removeItem(nbKey(id))
  }

  async function listSources(notebookId: string) {
    const keys = await storage.getKeys(srcPrefix(notebookId))
    const items = await Promise.all(keys.map(k => storage.getItem<Source>(k)))
    return items.filter((s): s is Source => !!s).sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt))
  }

  async function getSource(notebookId: string, id: string) {
    return (await storage.getItem<Source>(srcKey(notebookId, id))) ?? undefined
  }

  async function addSource(notebookId: string, input: SourceInput) {
    await require(notebookId)
    const source: Source = { ...input, id: randomUUID(), notebookId, fetchedAt: input.fetchedAt ?? new Date().toISOString() }
    await storage.setItem(srcKey(notebookId, source.id), source)
    return source
  }

  async function updateSource(notebookId: string, id: string, patch: SourcePatch) {
    const source = await getSource(notebookId, id)
    if (!source) throw new NotebookError('Source not found', 404)
    const next: Source = { ...source, ...patch, id, notebookId }
    await storage.setItem(srcKey(notebookId, id), next)
    return next
  }

  async function removeSource(notebookId: string, id: string) {
    await storage.removeItem(srcKey(notebookId, id))
  }

  return { brigadevRoot, list, get, require, create, update, remove, listSources, getSource, addSource, updateSource, removeSource }
}

export type NotebookStore = ReturnType<typeof createNotebookStore>
