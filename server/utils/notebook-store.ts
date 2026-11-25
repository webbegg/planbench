import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, normalize, sep } from 'node:path'
import type { JSONContent } from '@tiptap/core'
import type { Storage } from 'unstorage'
import type { Notebook, Source } from '../../shared/types/notebook'
import type { Project } from '../../shared/types/project'
import type { StageChatMessage } from '../../shared/types/stage-chat'
import type { RiskLevel, StageKey, StageRecord } from '../../shared/types/stages'
import { approvalBinding, computeStageStates, isRiskLevel, stagesFor, STAGE_INFO } from '../../shared/utils/stages'
import { defaultBrigadevRoot, ProgressDocError, resolveBrigadevDoc } from '../progress/brigadev'
import type { TriageGap, TriageResult, TriageView } from '../../shared/types/triage'
import { stageFingerprint, triageInputFingerprint } from '../scratch/fingerprint'
import * as scratch from '../scratch/store'
import { CloneError, cloneDestination, cloneRepo as gitClone, defaultGitRunner, parseRemoteUrl, type CloneOptions, type RemoteRepo } from '../projects/clone'
import { inspectFolder } from '../projects/local'
import { normalizeRemoteInput } from '../../shared/utils/remote-url'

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

/** An absolute path, normalized without a trailing separator; existence is checked by the caller. */
function validateRepoPathLoosely(repoPath: string | undefined): string {
  if (!repoPath?.trim()) throw new NotebookError('repoPath is required')
  if (!isAbsolute(repoPath)) throw new NotebookError('repoPath must be an absolute path')
  const normalized = normalize(repoPath)
  return normalized.length > 1 && normalized.endsWith(sep) ? normalized.slice(0, -1) : normalized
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

function validateRisk(risk: unknown): RiskLevel {
  if (!isRiskLevel(risk)) throw new NotebookError('risk must be low, normal or high')
  return risk
}

/** Runs a `.scratch` file operation, turning its errors into API errors. */
async function onFiles<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof scratch.ScratchError) throw new NotebookError(err.message, err.status)
    throw err
  }
}

export type NotebookInput = Pick<Notebook, 'title'> & Partial<Pick<Notebook, 'repoPath' | 'projectId'>> & {
  /** Initial Brief text (project notebooks: the map's `## Destination`). */
  brief?: string
}
export type NotebookPatch = Partial<Pick<Notebook, 'title' | 'repoPath' | 'progressDoc' | 'doc' | 'docMarkdown' | 'risk'>>
export type StageInput = Pick<StageRecord, 'docMarkdown'> & Partial<Pick<StageRecord, 'doc'>>
export type SourceInput = Omit<Source, 'id' | 'notebookId' | 'fetchedAt'> & { fetchedAt?: string }
export type SourcePatch = Partial<Omit<Source, 'id' | 'notebookId'>>
export type ProjectInput = Pick<Project, 'repoPath'> & Partial<Pick<Project, 'name'>>
export type ProjectNotebook = Pick<Notebook, 'id' | 'title' | 'slug' | 'projectId' | 'createdAt' | 'updatedAt'> & { missing?: boolean }

/** Newest chat messages kept per notebook and stage. */
export const MAX_CHAT_MESSAGES = 200

/** Editor JSON kept beside a file-backed document; valid only for the file content it was saved with. */
interface DocCache {
  fingerprint: string
  doc: JSONContent
}

/**
 * Notebook persistence. Two backends behind one interface:
 * - Project notebooks (`projectId`): the repo's `.scratch/<slug>/` files are the source of
 *   truth (Brief, stages, approvals, sources); the app keeps an index entry, chat threads
 *   and an editor-JSON cache.
 * - Notebooks without a project: everything in app storage.
 *
 * Keys: `projects:<id>`, `notebooks:<id>`, `sources:<notebookId>:<id>`, `stages:<notebookId>:<stage>`,
 * `chat:<notebookId>:<stage>`, `doccache:<notebookId>:<brief|stage>`.
 */
export interface NotebookStoreOptions {
  /** Folder `progressDoc` must live in (default `~/.brigadev`). */
  brigadevRoot?: string
  /** Where remote repositories are cloned (default `~/.planbench/repos`). */
  cloneRoot?: string
  /** Clones a remote into a folder; tests replace git. */
  cloneRepo?: (remote: RemoteRepo, dest: string, options?: Pick<CloneOptions, 'signal' | 'onProgress'>) => Promise<{ dest: string, reused: boolean }>
  /** Runs `git init` in a folder; tests replace git. */
  initRepo?: (path: string) => Promise<void>
}

type Loaded = { idx: Notebook, files?: { repoPath: string, feature: scratch.ScratchFeature } }

export function createNotebookStore(storage: Storage, options: NotebookStoreOptions = {}) {
  const brigadevRoot = options.brigadevRoot || defaultBrigadevRoot()
  const cloneRoot = options.cloneRoot || join(homedir(), '.planbench', 'repos')
  const clone = options.cloneRepo ?? ((remote: RemoteRepo, dest: string, o?: Pick<CloneOptions, 'signal' | 'onProgress'>) => gitClone(remote, dest, o))
  const initRepo = options.initRepo ?? (async (path: string) => {
    await defaultGitRunner(['init', path])
  })
  const projectKey = (id: string) => `projects:${id}`
  const nbKey = (id: string) => `notebooks:${id}`
  const srcPrefix = (notebookId: string) => `sources:${notebookId}`
  const srcKey = (notebookId: string, id: string) => `${srcPrefix(notebookId)}:${id}`
  const stagePrefix = (notebookId: string) => `stages:${notebookId}`
  const stageKey = (notebookId: string, key: StageKey) => `${stagePrefix(notebookId)}:${key}`
  const chatPrefix = (notebookId: string) => `chat:${notebookId}`
  const chatKey = (notebookId: string, key: StageKey) => `${chatPrefix(notebookId)}:${key}`
  const cachePrefix = (notebookId: string) => `doccache:${notebookId}`
  const cacheKey = (notebookId: string, part: StageKey | 'brief') => `${cachePrefix(notebookId)}:${part}`

  // ---- projects ----

  async function getProject(id: string) {
    return (await storage.getItem<Project>(projectKey(id))) ?? undefined
  }

  async function requireProject(id: string) {
    const project = await getProject(id)
    if (!project) throw new NotebookError('Project not found', 404)
    return project
  }

  async function listProjects() {
    const keys = await storage.getKeys('projects')
    const items = await Promise.all(keys.map(k => storage.getItem<Project>(k)))
    return items.filter((p): p is Project => !!p).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  /** Project registration runs one at a time, so a duplicate check and its write never interleave. */
  let projectQueue: Promise<unknown> = Promise.resolve()
  function serialProjects<T>(fn: () => Promise<T>): Promise<T> {
    const run = projectQueue.then(fn, fn)
    projectQueue = run.catch(() => undefined)
    return run
  }

  function createProject(input: ProjectInput & { remoteUrl?: string }) {
    return serialProjects(() => registerProject(input))
  }

  async function registerProject(input: ProjectInput & { remoteUrl?: string }) {
    const repoPath = await validateRepoPath(input.repoPath)
    if (!repoPath) throw new NotebookError('repoPath is required')
    if ((await listProjects()).some(p => p.repoPath === repoPath)) throw new NotebookError('This repository is already a project', 409)
    const project: Project = {
      id: randomUUID(),
      name: input.name?.trim().slice(0, 200) || basename(repoPath),
      repoPath,
      ...(input.remoteUrl && { remoteUrl: input.remoteUrl }),
      createdAt: new Date().toISOString()
    }
    await storage.setItem(projectKey(project.id), project)
    return project
  }

  /**
   * The add-project flow for a local folder: a git repository root becomes a project; a path that
   * already is one opens it (`existed`). Plain folders are refused unless `init` (then `git init`),
   * subfolders point at their repository root, and a missing path is refused.
   */
  function addLocalProject(input: ProjectInput & { init?: boolean }): Promise<{ project: Project, existed: boolean }> {
    return serialProjects(() => addLocalProjectNow(input))
  }

  async function addLocalProjectNow(input: ProjectInput & { init?: boolean }): Promise<{ project: Project, existed: boolean }> {
    const path = validateRepoPathLoosely(input.repoPath)
    const existing = (await listProjects()).find(p => p.repoPath === path)
    if (existing) return { project: existing, existed: true }
    const info = await inspectFolder(path)
    if (!info.exists) throw new NotebookError(`Folder not found: ${path}`)
    if (!info.isDirectory) throw new NotebookError(`Not a folder: ${path}`)
    if (!info.isRepo) {
      if (!input.init) throw new NotebookError('This folder is not a git repository. Initialize one here, or pick a repository folder.')
      await initRepo(path)
    } else if (info.root !== path) {
      throw new NotebookError(`This folder is inside the repository at ${info.root}. Add the repository root instead.`)
    }
    return { project: await registerProject({ repoPath: path, name: input.name }), existed: false }
  }

  function parseRemote(input: string) {
    try {
      return parseRemoteUrl(normalizeRemoteInput(input))
    } catch (err) {
      if (err instanceof CloneError) throw new NotebookError(err.message, err.status)
      throw err
    }
  }

  /** Where a URL (or `owner/repo`, or a repository page URL) would be cloned, and the project already there. */
  async function planClone(input: string) {
    const remote = parseRemote(input)
    const dest = cloneDestination(cloneRoot, remote)
    const project = (await listProjects()).find(p => p.repoPath === dest)
    return { remoteUrl: remote.url, name: remote.name, dest, ...(project && { project }) }
  }

  /**
   * Clones an https/SSH remote under the clone root (`<root>/<host>/<owner>/<repo>`) and makes it
   * a project. An existing clone of the same remote is reused; a URL that is already a project is refused.
   */
  async function cloneProject(input: { remoteUrl: string, name?: string }, run: Pick<CloneOptions, 'signal' | 'onProgress'> = {}) {
    const remote = parseRemote(input.remoteUrl)
    const dest = cloneDestination(cloneRoot, remote)
    if ((await listProjects()).some(p => p.repoPath === dest)) throw new NotebookError('This repository is already a project', 409)
    try {
      await clone(remote, dest, run)
    } catch (err) {
      if (err instanceof CloneError) throw err.status === 502 || err.reason ? err : new NotebookError(err.message, err.status)
      throw err
    }
    return createProject({ repoPath: dest, name: input.name?.trim() || remote.name, remoteUrl: remote.url })
  }

  /** Forgets the project and its notebooks in the app; the repo's files are left alone. */
  async function removeProject(id: string) {
    await requireProject(id)
    for (const nb of await list()) if (nb.projectId === id) await forget(nb.id)
    await storage.removeItem(projectKey(id))
  }

  // ---- notebooks ----

  async function load(id: string): Promise<Loaded | undefined> {
    const idx = (await storage.getItem<Notebook>(nbKey(id))) ?? undefined
    if (!idx?.projectId) return idx && { idx }
    const project = await requireProject(idx.projectId)
    const feature = await onFiles(() => scratch.readFeature(project.repoPath, idx.slug, id))
    return { idx, files: { repoPath: project.repoPath, feature } }
  }

  async function requireLoaded(id: string) {
    const loaded = await load(id)
    if (!loaded) throw new NotebookError('Notebook not found', 404)
    return loaded
  }

  async function cachedDoc(notebookId: string, part: StageKey | 'brief', fingerprint: string) {
    const cache = await storage.getItem<DocCache>(cacheKey(notebookId, part))
    return cache?.fingerprint === fingerprint ? cache.doc : undefined
  }

  async function setCache(notebookId: string, part: StageKey | 'brief', fingerprint: string, doc: JSONContent | undefined) {
    if (doc) await storage.setItem(cacheKey(notebookId, part), { fingerprint, doc } satisfies DocCache)
    else await storage.removeItem(cacheKey(notebookId, part))
  }

  /** Public notebook: the index entry, with file-backed fields read from `.scratch`. */
  async function view({ idx, files }: Loaded): Promise<Notebook> {
    if (!files) return idx
    const { feature, repoPath } = files
    const { doc: _doc, docMarkdown: _md, risk: _risk, ...rest } = idx
    if (feature.title !== idx.title) await storage.setItem(nbKey(idx.id), { ...idx, title: feature.title })
    const doc = await cachedDoc(idx.id, 'brief', feature.brief.fingerprint)
    return {
      ...rest,
      title: feature.title,
      repoPath,
      risk: feature.state?.risk ?? 'normal',
      docMarkdown: feature.brief.markdown,
      ...(doc && { doc })
    }
  }

  async function get(id: string) {
    const loaded = await load(id)
    return loaded && view(loaded)
  }

  async function require(id: string) {
    return view(await requireLoaded(id))
  }

  /** Index entries (cheap: no file reads), newest first. */
  async function list() {
    const keys = await storage.getKeys('notebooks')
    const items = await Promise.all(keys.map(k => storage.getItem<Notebook>(k)))
    return items
      .filter((n): n is Notebook => !!n)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  }

  async function strictCreatedAt() {
    const now = new Date().toISOString()
    const latest = (await list())[0]
    return latest && latest.createdAt >= now ? new Date(Date.parse(latest.createdAt) + 1).toISOString() : now
  }

  /** Creates `.scratch/<slug>`, adding `-2`, `-3`… when the folder exists. */
  async function createFeatureFolder(project: Project, base: string, init: Omit<scratch.CreateFeatureInput, 'slug'>) {
    for (let n = 1; n < 100; n++) {
      const slug = n === 1 ? base : `${base.slice(0, 56)}-${n}`
      try {
        await scratch.createFeature(project.repoPath, { ...init, slug })
        return slug
      } catch (err) {
        if (!(err instanceof scratch.ScratchError && err.status === 409)) throw err
      }
    }
    throw new NotebookError('Could not find a free folder name under .scratch', 409)
  }

  async function create(input: NotebookInput) {
    const title = validateTitle(input.title)
    const createdAt = await strictCreatedAt()
    const id = randomUUID()
    if (input.projectId) {
      const project = await requireProject(input.projectId)
      const slug = await onFiles(() => createFeatureFolder(project, slugify(title), { id, title, risk: 'normal', brief: input.brief }))
      await storage.setItem(nbKey(id), { id, title, slug, projectId: project.id, repoPath: project.repoPath, createdAt, updatedAt: createdAt } satisfies Notebook)
      return require(id)
    }
    const nb: Notebook = {
      id,
      title,
      slug: slugify(title),
      repoPath: await validateRepoPath(input.repoPath),
      ...(input.brief?.trim() && { docMarkdown: input.brief.trim() }),
      createdAt,
      updatedAt: createdAt
    }
    await storage.setItem(nbKey(nb.id), nb)
    return nb
  }

  async function update(id: string, patch: NotebookPatch) {
    const loaded = await requireLoaded(id)
    const { idx, files } = loaded
    if (!files) {
      const next: Notebook = {
        ...idx,
        ...(patch.title !== undefined && { title: validateTitle(patch.title) }),
        ...(patch.repoPath !== undefined && { repoPath: await validateRepoPath(patch.repoPath) }),
        ...(patch.progressDoc !== undefined && { progressDoc: await validateProgressDoc(patch.progressDoc, brigadevRoot) }),
        ...(patch.doc !== undefined && { doc: patch.doc }),
        ...(patch.docMarkdown !== undefined && { docMarkdown: patch.docMarkdown }),
        ...(patch.risk !== undefined && { risk: validateRisk(patch.risk) }),
        updatedAt: new Date().toISOString()
      }
      await storage.setItem(nbKey(id), next)
      return next
    }

    const { repoPath, feature } = files
    if (patch.repoPath !== undefined && normalize(patch.repoPath) !== repoPath) {
      throw new NotebookError('Project notebooks live in their project repository')
    }
    const title = patch.title !== undefined ? validateTitle(patch.title) : undefined
    const risk = patch.risk !== undefined ? validateRisk(patch.risk) : undefined
    const progressDoc = patch.progressDoc !== undefined ? await validateProgressDoc(patch.progressDoc, brigadevRoot) : idx.progressDoc
    await onFiles(async () => {
      if (title !== undefined) await scratch.setFeatureTitle(repoPath, idx.slug, title)
      if (risk !== undefined) await scratch.updateState(repoPath, idx.slug, s => ({ ...s, risk }), { id })
      if (patch.docMarkdown !== undefined) {
        const saved = await scratch.writeBrief(repoPath, idx.slug, patch.docMarkdown)
        await setCache(id, 'brief', saved.fingerprint, patch.doc)
      } else if (patch.doc !== undefined) {
        await setCache(id, 'brief', feature.brief.fingerprint, patch.doc)
      }
    })
    const next: Notebook = { ...idx, ...(title && { title }), progressDoc, updatedAt: new Date().toISOString() }
    if (!progressDoc) delete next.progressDoc
    await storage.setItem(nbKey(id), next)
    return require(id)
  }

  async function legacyStageRecords(notebookId: string) {
    const records: Partial<Record<StageKey, StageRecord>> = {}
    for (const key of Object.keys(STAGE_INFO) as StageKey[]) {
      const record = await storage.getItem<StageRecord>(stageKey(notebookId, key))
      if (record) records[key] = record
    }
    return records
  }

  async function stagesOf(loaded: Loaded) {
    const { idx, files } = loaded
    if (!files) {
      const risk = idx.risk ?? 'normal'
      const records = await legacyStageRecords(idx.id)
      return { risk, records, states: computeStageStates(risk, records) }
    }
    const risk = files.feature.state?.risk ?? 'normal'
    const records: Partial<Record<StageKey, StageRecord>> = {}
    for (const [key, record] of Object.entries(files.feature.stages) as [StageKey, StageRecord][]) {
      const doc = await cachedDoc(idx.id, key, record.fingerprint)
      records[key] = { ...record, ...(doc && { doc }) }
    }
    return { risk, records, states: computeStageStates(risk, records) }
  }

  /** Risk level plus the deterministic state of every stage in its pipeline. */
  async function stages(notebookId: string) {
    return stagesOf(await requireLoaded(notebookId))
  }

  async function stageInPipeline(notebookId: string, key: StageKey) {
    const loaded = await requireLoaded(notebookId)
    const ctx = await stagesOf(loaded)
    if (!stagesFor(ctx.risk).includes(key)) {
      throw new NotebookError(`${STAGE_INFO[key].label} is not part of the ${ctx.risk}-risk pipeline`)
    }
    const state = ctx.states.find(s => s.key === key)!
    return { ...ctx, state, loaded }
  }

  function lockedError(blockedBy: StageKey) {
    return new NotebookError(`Approve ${STAGE_INFO[blockedBy].label} first`, 409)
  }

  /** Saves a stage document; locked stages (an upstream stage is not approved) are read-only. */
  async function saveStage(notebookId: string, key: StageKey, input: StageInput) {
    const { state, loaded: { files } } = await stageInPipeline(notebookId, key)
    if (state.locked) throw lockedError(state.blockedBy!)
    if (files) {
      const written = await onFiles(() => scratch.writeStage(files.repoPath, files.feature.slug, key, input.docMarkdown))
      await setCache(notebookId, key, written.fingerprint, input.doc)
      const approval = state.record?.approval
      return { ...written, ...(input.doc && { doc: input.doc }), ...(approval && { approval }) } as StageRecord
    }
    const record: StageRecord = {
      ...state.record,
      key,
      ...(input.doc !== undefined && { doc: input.doc }),
      docMarkdown: input.docMarkdown,
      fingerprint: stageFingerprint(input.docMarkdown),
      updatedAt: new Date().toISOString()
    }
    await storage.setItem(stageKey(notebookId, key), record)
    return record
  }

  /**
   * Records a human approval of the exact version the user saw (`fingerprint`),
   * bound to the current upstream approvals.
   */
  async function approveStage(notebookId: string, key: StageKey, fingerprint: string) {
    const { risk, records, state, loaded: { files } } = await stageInPipeline(notebookId, key)
    if (state.locked) throw lockedError(state.blockedBy!)
    if (state.status === 'empty' || !state.record) throw new NotebookError('Cannot approve an empty stage')
    if (state.record.fingerprint !== fingerprint) {
      throw new NotebookError('The stage changed since you reviewed it; review the current version', 409)
    }
    const approval = { fingerprint, upstream: approvalBinding(risk, records, key)!, approvedAt: new Date().toISOString() }
    const record: StageRecord = { ...state.record, approval }
    if (files) {
      await onFiles(() => scratch.updateState(files.repoPath, files.feature.slug, s => ({ ...s, approvals: { ...s.approvals, [key]: approval } }), { id: notebookId }))
    } else {
      await storage.setItem(stageKey(notebookId, key), record)
    }
    return record
  }

  async function revokeStage(notebookId: string, key: StageKey) {
    const { state, loaded: { files } } = await stageInPipeline(notebookId, key)
    if (!state.record?.approval) return state.record
    const { approval: _revoked, ...record } = state.record
    if (files) {
      await onFiles(() => scratch.updateState(files.repoPath, files.feature.slug, (s) => {
        const { [key]: _gone, ...approvals } = s.approvals
        return { ...s, approvals }
      }, { id: notebookId }))
    } else {
      await storage.setItem(stageKey(notebookId, key), record)
    }
    return record as StageRecord
  }

  /** Drops everything the app keeps for a notebook (never touches repo files). */
  async function forget(id: string) {
    for (const prefix of [stagePrefix(id), chatPrefix(id), srcPrefix(id), cachePrefix(id)]) {
      const keys = await storage.getKeys(prefix)
      await Promise.all(keys.map(k => storage.removeItem(k)))
    }
    await storage.removeItem(nbKey(id))
  }

  /** Deletes a notebook; a project notebook's folder is archived under `.scratch/.archived/`. */
  async function remove(id: string) {
    const idx = await storage.getItem<Notebook>(nbKey(id))
    const project = idx?.projectId ? await getProject(idx.projectId) : undefined
    if (idx && project) {
      await onFiles(() => scratch.archiveFeature(project.repoPath, idx.slug)).catch((err) => {
        if (!(err instanceof NotebookError && err.status === 404)) throw err
      })
    }
    await forget(id)
  }

  /**
   * Reconciles a project's index entries with its `.scratch/*` folders: folders made outside
   * the app get an entry (nothing is written to them), renamed folders are followed through
   * their `state.json` id. Entries whose folder is gone stay, flagged `missing`.
   */
  async function syncProject(projectId: string): Promise<ProjectNotebook[]> {
    const project = await requireProject(projectId)
    const features = await onFiles(() => scratch.listFeatures(project.repoPath))
    const entries = (await list()).filter(n => n.projectId === projectId)
    const byId = new Map(entries.map(n => [n.id, n]))
    const bySlug = new Map(entries.map(n => [n.slug, n]))
    const seen = new Set<string>()
    for (const feature of features) {
      const match = (feature.id && byId.get(feature.id)) || bySlug.get(feature.slug)
      if (match && !seen.has(match.id)) {
        seen.add(match.id)
        if (match.slug !== feature.slug || match.title !== feature.title) {
          const next = { ...match, slug: feature.slug, title: feature.title }
          await storage.setItem(nbKey(match.id), next)
          byId.set(match.id, next)
        }
        continue
      }
      const taken = feature.id && (await storage.getItem<Notebook>(nbKey(feature.id)))
      const id = feature.id && !taken ? feature.id : randomUUID()
      const nb: Notebook = { id, title: feature.title, slug: feature.slug, projectId, repoPath: project.repoPath, createdAt: feature.updatedAt, updatedAt: feature.updatedAt }
      await storage.setItem(nbKey(id), nb)
      byId.set(id, nb)
      seen.add(id)
    }
    return [...byId.values()]
      .map(n => ({ id: n.id, title: n.title, slug: n.slug, projectId, createdAt: n.createdAt, updatedAt: n.updatedAt, ...(!seen.has(n.id) && { missing: true }) }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.slug.localeCompare(b.slug))
  }

  /**
   * One-time move of notebooks made before projects: each one with a repo is copied into
   * `<repo>/.scratch/<slug>/` (project created as needed) and switched to the files. The old
   * app data is kept. Safe to re-run: adopted notebooks are skipped, an interrupted copy resumes.
   */
  async function adoptLegacyNotebooks() {
    const adopted: string[] = []
    const skipped: string[] = []
    for (const idx of await list()) {
      if (!idx.repoPath || idx.projectId) continue
      if (!(await stat(idx.repoPath).catch(() => undefined))?.isDirectory()) {
        skipped.push(idx.id)
        continue
      }
      const project = (await listProjects()).find(p => p.repoPath === normalize(idx.repoPath!))
        ?? await createProject({ repoPath: idx.repoPath })
      const risk = idx.risk ?? 'normal'
      const resumable = (await onFiles(() => scratch.listFeatures(project.repoPath))).find(f => f.id === idx.id)
      const slug = resumable?.slug
        ?? await onFiles(() => createFeatureFolder(project, idx.slug, { id: idx.id, title: idx.title, risk }))
      await onFiles(async () => {
        const brief = await scratch.writeBrief(project.repoPath, slug, idx.docMarkdown ?? '')
        await setCache(idx.id, 'brief', brief.fingerprint, idx.doc)
        const records = await legacyStageRecords(idx.id)
        const pipeline = stagesFor(risk)
        // quick and spec share spec.md: write the one in the current pipeline last
        const order = (Object.keys(records) as StageKey[]).sort((a, b) => Number(pipeline.includes(a)) - Number(pipeline.includes(b)))
        for (const key of order) {
          const written = await scratch.writeStage(project.repoPath, slug, key, records[key]!.docMarkdown)
          await setCache(idx.id, key, written.fingerprint, records[key]!.doc)
        }
        const approvals = Object.fromEntries(order.filter(k => records[k]!.approval).map(k => [k, records[k]!.approval!]))
        await scratch.updateState(project.repoPath, slug, s => ({ ...s, id: idx.id, risk, approvals }), { id: idx.id })
        for (const source of await legacySources(idx.id)) await scratch.writeSourceFile(project.repoPath, slug, source)
      })
      await storage.setItem(nbKey(idx.id), { ...idx, projectId: project.id, slug, repoPath: project.repoPath })
      adopted.push(idx.id)
    }
    return { adopted, skipped }
  }

  // ---- chat (always app storage) ----

  async function chatMessages(notebookId: string, key: StageKey) {
    return (await storage.getItem<StageChatMessage[]>(chatKey(notebookId, key))) ?? []
  }

  /** Appends to a stage's chat thread (newest `MAX_CHAT_MESSAGES` kept) and returns the thread. */
  async function appendChatMessage(notebookId: string, key: StageKey, message: StageChatMessage) {
    const messages = [...await chatMessages(notebookId, key), message].slice(-MAX_CHAT_MESSAGES)
    await storage.setItem(chatKey(notebookId, key), messages)
    return messages
  }

  async function clearChat(notebookId: string, key: StageKey) {
    await storage.removeItem(chatKey(notebookId, key))
  }

  // ---- sources ----

  async function legacySources(notebookId: string) {
    const keys = await storage.getKeys(srcPrefix(notebookId))
    const items = await Promise.all(keys.map(k => storage.getItem<Source>(k)))
    return items.filter((s): s is Source => !!s).sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt))
  }

  async function listSources(notebookId: string) {
    const loaded = await load(notebookId)
    return loaded?.files ? loaded.files.feature.sources : legacySources(notebookId)
  }

  async function getSource(notebookId: string, id: string) {
    const loaded = await load(notebookId)
    if (loaded?.files) return loaded.files.feature.sources.find(s => s.id === id)
    return (await storage.getItem<Source>(srcKey(notebookId, id))) ?? undefined
  }

  async function addSource(notebookId: string, input: SourceInput) {
    const { files } = await requireLoaded(notebookId)
    const source: Source = { ...input, id: randomUUID(), notebookId, fetchedAt: input.fetchedAt ?? new Date().toISOString() }
    if (files) await onFiles(() => scratch.writeSourceFile(files.repoPath, files.feature.slug, source))
    else await storage.setItem(srcKey(notebookId, source.id), source)
    return source
  }

  async function updateSource(notebookId: string, id: string, patch: SourcePatch) {
    const loaded = await load(notebookId)
    const source = await getSource(notebookId, id)
    if (!source) throw new NotebookError('Source not found', 404)
    const next: Source = { ...source, ...patch, id, notebookId }
    if (loaded?.files) {
      const { repoPath, feature } = loaded.files
      await onFiles(() => scratch.writeSourceFile(repoPath, feature.slug, next))
    } else {
      await storage.setItem(srcKey(notebookId, id), next)
    }
    return next
  }

  async function removeSource(notebookId: string, id: string) {
    const loaded = await load(notebookId)
    if (loaded?.files) {
      const { repoPath, feature } = loaded.files
      await onFiles(() => scratch.removeSourceFile(repoPath, feature.slug, id))
    } else {
      await storage.removeItem(srcKey(notebookId, id))
    }
  }

  // ---- triage ----

  async function requireFiles(notebookId: string, why = 'Triage reads the repository') {
    const loaded = await requireLoaded(notebookId)
    if (!loaded.files) throw new NotebookError(`${why}: move this notebook into a project first`)
    return { ...loaded, files: loaded.files }
  }

  /** Everything the triage agent reads: the repo, the intake (Brief + sources) and the tickets already written. */
  async function triageInput(notebookId: string) {
    const { files: { repoPath, feature } } = await requireFiles(notebookId)
    return {
      repoPath,
      slug: feature.slug,
      title: feature.title,
      briefMarkdown: feature.brief.markdown,
      sources: feature.sources,
      /** What this run reads; pass it to `saveTriage` so edits made during the run make it stale. */
      inputFingerprint: triageInputFingerprint(feature.brief.markdown, feature.sources.map(s => s.id)),
      issues: feature.issues.map(({ file, title, type, status }) => ({ file, title, type, status }))
    }
  }

  /** `inputFingerprint`: from the `triageInput` the run started with (default: the intake as it is now). */
  async function saveTriage(notebookId: string, result: TriageResult, inputFingerprint?: string) {
    const { idx, files: { repoPath, feature } } = await requireFiles(notebookId)
    return onFiles(() => scratch.writeTriage(repoPath, feature.slug, result, feature.sources.map(s => s.id), { id: idx.id, inputFingerprint }))
  }

  async function triage(notebookId: string): Promise<TriageView> {
    const { files } = await requireLoaded(notebookId)
    const record = files?.feature.state?.triage
    if (!files || !record) return { stale: false }
    const current = triageInputFingerprint(files.feature.brief.markdown, files.feature.sources.map(s => s.id))
    return { triage: record, stale: current !== record.inputFingerprint }
  }

  // ---- tickets (grilling) ----

  /** The feature's ticket files; none for notebooks outside a project. */
  async function issues(notebookId: string) {
    const { files } = await requireLoaded(notebookId)
    return files?.feature.issues ?? []
  }

  async function answerIssue(notebookId: string, file: string, answer: string) {
    const { files: { repoPath, feature } } = await requireFiles(notebookId, 'Questions live in the repository')
    return onFiles(() => scratch.answerIssue(repoPath, feature.slug, file, answer))
  }

  /** "Decide later" on a non-blocking ticket, on an assumption the map records. */
  async function deferIssue(notebookId: string, file: string, assumption: string) {
    const { files: { repoPath, feature } } = await requireFiles(notebookId, 'Questions live in the repository')
    return onFiles(() => scratch.deferIssue(repoPath, feature.slug, file, assumption))
  }

  /** Questions found from the Questions tab, written as tickets (`Source: questions`). */
  async function saveFoundQuestions(notebookId: string, gaps: TriageGap[]) {
    const { files: { repoPath, feature } } = await requireFiles(notebookId, 'Questions live in the repository')
    return onFiles(() => scratch.writeQuestionIssues(repoPath, feature.slug, gaps))
  }

  // ---- tasks (the implementation plan, split into tickets) ----

  /** Writes one `Type: task` ticket per plan task; the plan (or quick plan) must be approved as it is now. */
  async function createTasks(notebookId: string) {
    const { files: { repoPath, feature } } = await requireFiles(notebookId, 'Task tickets live in the repository')
    const { risk, states } = await stages(notebookId)
    const key = risk === 'low' ? 'quick' : 'plan'
    const state = states.find(s => s.key === key)
    if (state?.status !== 'approved') throw new NotebookError(`Approve the ${STAGE_INFO[key].label} first`, 409)
    return onFiles(() => scratch.writeTaskIssues(repoPath, feature.slug, key, state.record!.fingerprint))
  }

  return {
    brigadevRoot,
    listProjects, getProject, requireProject, createProject, addLocalProject, planClone, cloneProject, removeProject, syncProject, adoptLegacyNotebooks,
    list, get, require, create, update, remove,
    stages, saveStage, approveStage, revokeStage,
    chatMessages, appendChatMessage, clearChat,
    listSources, getSource, addSource, updateSource, removeSource,
    triageInput, saveTriage, triage,
    issues, answerIssue, deferIssue, saveFoundQuestions, createTasks
  }
}

export type NotebookStore = ReturnType<typeof createNotebookStore>
