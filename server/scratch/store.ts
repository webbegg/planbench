import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import type { Source } from '../../shared/types/notebook'
import type { RiskLevel, StageApproval, StageKey, StageRecord } from '../../shared/types/stages'
import type { TriageGap, TriageRecord, TriageResult } from '../../shared/types/triage'
import { GRILLING_TYPES } from '../../shared/types/issue'
import { isRiskLevel, isStageKey } from '../../shared/utils/stages'
import { stageFingerprint, triageInputFingerprint } from './fingerprint'
import { addDecision, deferIssueText, ISSUE_FILE, ISSUE_PATH, parseIssue, planTriageIssues, resolveIssueText, type IssueInfo } from './issues'
import { parsePlanTasks, planTaskIssues } from './tasks'
import {
  docBody,
  docTitle,
  featureDir,
  isFeatureSlug,
  keepCommentLines,
  setSection,
  parseScratchDoc,
  parseSourceFile,
  serializeScratchDoc,
  serializeSourceFile,
  setDocBody,
  type ScratchDoc
} from './format'

/**
 * File store for one repo's `.scratch/` (the mattpocock/skills local tracker).
 * The files are the source of truth; `state.json` holds only what the skills
 * have no place for (planning depth, approval receipts). Reads never write, so
 * folders made by the skills stay untouched until the user changes them in the app.
 */
export class ScratchError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export interface ScratchState {
  version: 1
  id: string
  risk: RiskLevel
  createdAt: string
  approvals: Partial<Record<StageKey, StageApproval>>
  triage?: TriageRecord
  /** Keys written by something else; kept on every update. */
  [extra: string]: unknown
}

export interface FeatureSummary {
  slug: string
  title: string
  id?: string
  risk?: RiskLevel
  updatedAt: string
}

export interface ScratchFeature {
  slug: string
  dir: string
  title: string
  state?: ScratchState
  brief: { markdown: string, fingerprint: string, updatedAt?: string }
  stages: Partial<Record<StageKey, StageRecord>>
  sources: Source[]
  /** Wayfinder tickets in `issues/`, by number. */
  issues: IssueInfo[]
}

/** Stage document per stage key, relative to the feature folder. `quick` shares `spec.md`. */
export const STAGE_FILES: Record<StageKey, { path: string, kind: string }> = {
  research: { path: 'research/README.md', kind: 'Research' },
  spec: { path: 'spec.md', kind: 'Spec' },
  design: { path: 'design.md', kind: 'Design' },
  plan: { path: 'plan.md', kind: 'Plan' },
  quick: { path: 'spec.md', kind: 'Spec' }
}

const MAP_FILE = 'map.md'
const STATE_FILE = 'state.json'
const SOURCE_ID = /^[A-Za-z0-9_-]{1,80}$/

const locks = new Map<string, Promise<unknown>>()

/** Runs `fn` after every earlier call for the same key (in-process read-modify-write guard). */
function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
  locks.set(key, run)
  return run.finally(() => {
    if (locks.get(key) === run) locks.delete(key)
  })
}

async function lstatOrUndefined(path: string) {
  return lstat(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return undefined
    throw err
  })
}

/** Missing is fine; anything that exists must be a real directory (never a symlink). */
async function assertRealDir(path: string, label: string) {
  const info = await lstatOrUndefined(path)
  if (info && (info.isSymbolicLink() || !info.isDirectory())) throw new ScratchError(`${label} must be a real folder, not a link or file`)
  return !!info
}

async function scratchRoot(repoPath: string) {
  if (typeof repoPath !== 'string' || !isAbsolute(repoPath)) throw new ScratchError('repoPath must be an absolute path')
  const root = join(normalize(repoPath), '.scratch')
  return { root, exists: await assertRealDir(root, '.scratch') }
}

async function featurePath(repoPath: string, slug: string, { mustExist = true } = {}) {
  if (!isFeatureSlug(slug)) throw new ScratchError(`Invalid feature folder name: ${slug}`)
  await scratchRoot(repoPath)
  const dir = featureDir(repoPath, slug)
  const exists = await assertRealDir(dir, `.scratch/${slug}`)
  if (mustExist && !exists) throw new ScratchError(`.scratch/${slug} not found`, 404)
  return dir
}

/** Reads a file inside the feature folder; rejects links in the file or its parent folders. */
async function readInside(dir: string, rel: string) {
  const parts = rel.split('/')
  for (let i = 1; i < parts.length; i++) {
    if (!await assertRealDir(join(dir, ...parts.slice(0, i)), parts.slice(0, i).join('/'))) return undefined
  }
  const path = join(dir, rel)
  const info = await lstatOrUndefined(path)
  if (!info) return undefined
  if (info.isSymbolicLink() || !info.isFile()) throw new ScratchError(`${rel} must be a regular file, not a link`)
  return { text: await readFile(path, 'utf8'), mtime: info.mtime.toISOString() }
}

/** Atomic write (temp file + rename) inside the feature folder, refusing links. */
async function writeInside(dir: string, rel: string, text: string) {
  const parts = rel.split('/')
  for (let i = 1; i < parts.length; i++) {
    const sub = join(dir, ...parts.slice(0, i))
    if (!await assertRealDir(sub, parts.slice(0, i).join('/'))) await mkdir(sub)
  }
  const path = join(dir, rel)
  const info = await lstatOrUndefined(path)
  if (info && (info.isSymbolicLink() || !info.isFile())) throw new ScratchError(`${rel} must be a regular file, not a link`)
  const tmp = join(dirname(path), `.${parts.at(-1)}.tmp-${randomUUID()}`)
  try {
    await writeFile(tmp, text, { flag: 'wx' })
    await rename(tmp, path)
  } catch (err) {
    await rm(tmp, { force: true })
    throw err
  }
}

function parseState(text: string | undefined): ScratchState | undefined {
  if (text === undefined) return undefined
  let raw: Partial<ScratchState>
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ScratchError('state.json is not valid JSON', 422)
  }
  const approvals: ScratchState['approvals'] = {}
  for (const [key, value] of Object.entries(raw.approvals ?? {})) {
    if (isStageKey(key) && typeof value?.fingerprint === 'string') approvals[key] = value
  }
  const triage = raw.triage && typeof raw.triage === 'object' && typeof raw.triage.inputFingerprint === 'string' && Array.isArray(raw.triage.gaps)
    ? raw.triage
    : undefined
  const { triage: _triage, ...rest } = raw
  return {
    ...rest,
    ...(triage && { triage }),
    version: 1,
    id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID(),
    risk: isRiskLevel(raw.risk) ? raw.risk : 'normal',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date(0).toISOString(),
    approvals
  }
}

async function readState(dir: string) {
  return parseState((await readInside(dir, STATE_FILE))?.text)
}

function titleOf(map: ScratchDoc | undefined, spec: ScratchDoc | undefined, slug: string) {
  return (map && docTitle(map)) || (spec && docTitle(spec)) || slug
}

async function readDoc(dir: string, rel: string) {
  const file = await readInside(dir, rel)
  return file && { doc: parseScratchDoc(file.text), mtime: file.mtime }
}

export interface CreateFeatureInput {
  slug: string
  id: string
  title: string
  risk: RiskLevel
  /** Initial `## Destination` text. */
  brief?: string
}

/** New wayfinder-style map plus `state.json`; 409 when the folder exists. */
export async function createFeature(repoPath: string, input: CreateFeatureInput) {
  const { root } = await scratchRoot(repoPath)
  const dir = await featurePath(repoPath, input.slug, { mustExist: false })
  return withLock(dir, async () => {
    await mkdir(root, { recursive: true })
    try {
      await mkdir(dir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new ScratchError(`.scratch/${input.slug} already exists`, 409)
      throw err
    }
    const title = input.title.replace(/\s+/g, ' ').trim()
    const map = [
      `# Map: ${title}`, '', 'Label: wayfinder:map', '',
      '## Destination', '', ...(input.brief?.trim() ? [input.brief.trim(), ''] : []),
      '## Notes', '',
      '## Decisions so far', '', '<!-- one line per resolved ticket: [title](issues/NN-slug.md): gist -->', '',
      '## Not yet specified', '',
      '## Out of scope', ''
    ].join('\n')
    const state: ScratchState = { version: 1, id: input.id, risk: input.risk, createdAt: new Date().toISOString(), approvals: {} }
    await writeInside(dir, MAP_FILE, map)
    await writeInside(dir, STATE_FILE, `${JSON.stringify(state, null, 2)}\n`)
    return state
  })
}

/** Feature folders under `.scratch/`, newest change first. */
export async function listFeatures(repoPath: string): Promise<FeatureSummary[]> {
  const { root, exists } = await scratchRoot(repoPath)
  if (!exists) return []
  const entries = await readdir(root, { withFileTypes: true })
  const features = await Promise.all(entries
    .filter(e => e.isDirectory() && isFeatureSlug(e.name))
    .map(async (e) => {
      const dir = join(root, e.name)
      try {
        const [map, spec, state, files] = await Promise.all([
          readDoc(dir, MAP_FILE), readDoc(dir, 'spec.md'), readState(dir).catch(() => undefined), readdir(dir, { withFileTypes: true })
        ])
        const mtimes = await Promise.all(files.filter(f => f.isFile()).map(f => lstat(join(dir, f.name)).then(s => s.mtime.toISOString())))
        const updatedAt = mtimes.sort().at(-1) ?? (await lstat(dir)).mtime.toISOString()
        return { slug: e.name, title: titleOf(map?.doc, spec?.doc, e.name), id: state?.id, ...(state && { risk: state.risk }), updatedAt }
      } catch {
        return undefined
      }
    }))
  return features
    .filter((f): f is NonNullable<typeof f> => !!f)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.slug.localeCompare(b.slug))
}

/** Everything the app shows for a feature; never writes. */
export async function readFeature(repoPath: string, slug: string, notebookId?: string): Promise<ScratchFeature> {
  const dir = await featurePath(repoPath, slug)
  const [map, state] = await Promise.all([readDoc(dir, MAP_FILE), readState(dir)])
  const stages: ScratchFeature['stages'] = {}
  const docs = new Map<string, Awaited<ReturnType<typeof readDoc>>>()
  for (const [key, { path }] of Object.entries(STAGE_FILES) as [StageKey, { path: string }][]) {
    if (!docs.has(path)) docs.set(path, await readDoc(dir, path))
    const file = docs.get(path)
    if (!file) continue
    const docMarkdown = docBody(file.doc)
    const approval = state?.approvals[key]
    stages[key] = { key, docMarkdown, fingerprint: stageFingerprint(docMarkdown), updatedAt: file.mtime, ...(approval && { approval }) }
  }
  const briefMarkdown = map ? docBody(map.doc) : ''
  return {
    slug,
    dir,
    title: titleOf(map?.doc, docs.get('spec.md')?.doc, slug),
    ...(state && { state }),
    brief: { markdown: briefMarkdown, fingerprint: stageFingerprint(briefMarkdown), ...(map && { updatedAt: map.mtime }) },
    stages,
    sources: await readSources(dir, notebookId ?? state?.id ?? slug),
    issues: await readIssues(dir)
  }
}

async function readIssues(dir: string): Promise<IssueInfo[]> {
  if (!await assertRealDir(join(dir, 'issues'), 'issues')) return []
  const names = (await readdir(join(dir, 'issues'))).filter(n => ISSUE_FILE.test(n))
  const issues = await Promise.all(names.map(async (name) => {
    const file = await readInside(dir, `issues/${name}`).catch(() => undefined)
    return file && parseIssue(`issues/${name}`, file.text)
  }))
  return issues.filter((i): i is IssueInfo => !!i).sort((a, b) => a.number - b.number || a.file.localeCompare(b.file))
}

/**
 * Applies a triage assessment: replaces its own untouched tickets, writes one ticket per new gap,
 * puts the fog in the map's "Not yet specified" section and records the result in `state.json`.
 * The planning depth is not changed: the user accepts or overrides the recommendation.
 */
export async function writeTriage(
  repoPath: string,
  slug: string,
  result: TriageResult,
  sourceIds: string[],
  { id, now = new Date(), inputFingerprint }: { id?: string, now?: Date, inputFingerprint?: string } = {}
): Promise<TriageRecord> {
  const dir = await featurePath(repoPath, slug)
  return withLock(dir, async () => {
    const plan = planTriageIssues(await readIssues(dir), result.gaps)
    for (const file of plan.remove) await rm(join(dir, file))
    for (const { file, text } of plan.create) await writeInside(dir, file, text)

    const map = (await readDoc(dir, MAP_FILE))?.doc
      ?? { headLines: [`# Map: ${slug}`, '', 'Label: wayfinder:map'], gap: '\n', body: '' }
    const fog = result.fog.map(item => `- ${item.replace(/\s+/g, ' ')}`).join('\n')
    const body = setSection(docBody(map), 'Not yet specified', fog)
    await writeInside(dir, MAP_FILE, serializeScratchDoc(setDocBody(map, body)))

    const record: TriageRecord = {
      ...result,
      gaps: result.gaps.map((gap, i) => ({ ...gap, issue: plan.issueFor[i] })),
      inputFingerprint: inputFingerprint ?? triageInputFingerprint(docBody(setDocBody(map, body)), sourceIds),
      ranAt: now.toISOString()
    }
    const state = await readState(dir)
      ?? { version: 1 as const, id: id ?? randomUUID(), risk: 'normal' as const, createdAt: now.toISOString(), approvals: {} }
    await writeInside(dir, STATE_FILE, `${JSON.stringify({ ...state, triage: record }, null, 2)}\n`)
    return record
  })
}

/**
 * Resolves a ticket: the answer under `## Answer`, `Status: resolved`, and its gist indexed in the
 * map's "Decisions so far" (a section the triage fingerprint ignores, so triage does not go stale).
 */
export async function answerIssue(repoPath: string, slug: string, file: string, answer: string): Promise<IssueInfo> {
  if (!ISSUE_PATH.test(file)) throw new ScratchError(`Not a ticket file: ${file}`)
  if (!answer.trim()) throw new ScratchError('The answer is empty')
  const dir = await featurePath(repoPath, slug)
  return withLock(dir, async () => {
    const current = await readInside(dir, file)
    if (!current) throw new ScratchError(`${file} not found`, 404)
    const text = resolveIssueText(current.text, answer)
    const issue = parseIssue(file, text)
    await writeInside(dir, file, text)

    const map = (await readDoc(dir, MAP_FILE))?.doc
      ?? { headLines: [`# Map: ${slug}`, '', 'Label: wayfinder:map'], gap: '\n', body: '' }
    await writeInside(dir, MAP_FILE, serializeScratchDoc(setDocBody(map, addDecision(docBody(map), issue, answer))))
    return issue
  })
}

/**
 * "Decide later" on a non-blocking ticket: `Status: deferred`, the `Assumption:` the plan runs on,
 * and an "Assumed: …" line in Decisions so far (replaced when someone answers it).
 */
export async function deferIssue(repoPath: string, slug: string, file: string, assumption: string): Promise<IssueInfo> {
  if (!ISSUE_PATH.test(file)) throw new ScratchError(`Not a ticket file: ${file}`)
  if (!assumption.trim()) throw new ScratchError('Say what the plan should assume meanwhile')
  const dir = await featurePath(repoPath, slug)
  return withLock(dir, async () => {
    const current = await readInside(dir, file)
    if (!current) throw new ScratchError(`${file} not found`, 404)
    const before = parseIssue(file, current.text)
    if (!GRILLING_TYPES.includes(before.type ?? '')) throw new ScratchError('Only questions can be decided later', 409)
    if (before.blocking) throw new ScratchError('A blocking question can\'t wait: answer it (or accept the recommendation)', 409)
    if (before.status === 'resolved' || before.status === 'closed') throw new ScratchError('This question is already answered', 409)
    const text = deferIssueText(current.text, assumption)
    const issue = parseIssue(file, text)
    await writeInside(dir, file, text)

    const map = (await readDoc(dir, MAP_FILE))?.doc
      ?? { headLines: [`# Map: ${slug}`, '', 'Label: wayfinder:map'], gap: '\n', body: '' }
    await writeInside(dir, MAP_FILE, serializeScratchDoc(setDocBody(map, addDecision(docBody(map), issue, `Assumed: ${assumption.trim()} (decide later)`))))
    return issue
  })
}

/**
 * Writes questions found from the Questions tab as tickets (`Source: questions`): replaces its own
 * untouched ones, keeps everything else, and reuses a ticket that already asks the same question.
 * Returns the ticket of each question, in order.
 */
export async function writeQuestionIssues(repoPath: string, slug: string, gaps: TriageGap[]): Promise<IssueInfo[]> {
  const dir = await featurePath(repoPath, slug)
  return withLock(dir, async () => {
    // "Find more": the model was told not to re-ask existing tickets, so missing ones are kept (verify B1)
    const plan = planTriageIssues(await readIssues(dir), gaps, 'questions', { replaceOwn: false })
    for (const file of plan.remove) await rm(join(dir, file))
    for (const { file, text } of plan.create) await writeInside(dir, file, text)
    const byFile = new Map((await readIssues(dir)).map(i => [i.file, i]))
    return plan.issueFor.map(file => byFile.get(file)).filter((i): i is IssueInfo => !!i)
  })
}

/**
 * Splits the plan stage document (`plan.md`, or `spec.md` for the quick plan) into `Type: task`
 * tickets. Untouched tickets from an earlier split are rewritten; started ones are kept.
 */
export async function writeTaskIssues(repoPath: string, slug: string, key: 'plan' | 'quick', approvedFingerprint: string) {
  const dir = await featurePath(repoPath, slug)
  return withLock(dir, async () => {
    const doc = await readDoc(dir, STAGE_FILES[key].path)
    const markdown = doc ? docBody(doc.doc) : ''
    // Re-checked under the lock: only the exact version that was approved is split
    if (stageFingerprint(markdown) !== approvedFingerprint) throw new ScratchError('The plan changed since it was approved; approve it again', 409)
    const tasks = parsePlanTasks(markdown)
    if (!tasks.length) throw new ScratchError('The plan has no tasks: add "### T1: title" blocks (or "- **T1:** …" bullets) under ## Tasks', 422)
    const plan = planTaskIssues(await readIssues(dir), tasks)
    for (const file of plan.remove) await rm(join(dir, file))
    for (const { file, text } of plan.create) await writeInside(dir, file, text)
    return { created: plan.create.length, kept: plan.kept.length, removed: plan.remove.length, issues: await readIssues(dir) }
  })
}

async function readSources(dir: string, notebookId: string) {
  if (!await assertRealDir(join(dir, 'sources'), 'sources')) return []
  const names = (await readdir(join(dir, 'sources'))).filter(n => n.endsWith('.md') && SOURCE_ID.test(n.slice(0, -3)))
  const sources = await Promise.all(names.map(async (name) => {
    const file = await readInside(dir, `sources/${name}`)
    try {
      return file && parseSourceFile(file.text, name.slice(0, -3), notebookId)
    } catch {
      return undefined
    }
  }))
  return sources.filter((s): s is Source => !!s).sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt) || a.id.localeCompare(b.id))
}

/** Rewrites a doc's body, creating it with a skills-style head when missing. */
async function writeDocBody(repoPath: string, slug: string, rel: string, head: (title: string) => string[], markdown: string) {
  const dir = await featurePath(repoPath, slug)
  return withLock(dir, async () => {
    const existing = await readDoc(dir, rel)
    let doc = existing?.doc
    if (!doc) {
      const [map, spec] = await Promise.all([readDoc(dir, MAP_FILE), readDoc(dir, 'spec.md')])
      doc = { headLines: head(titleOf(map?.doc, spec?.doc, slug)), gap: '\n', body: '' }
    }
    const next = setDocBody(doc, existing ? keepCommentLines(docBody(existing.doc), markdown) : markdown)
    await writeInside(dir, rel, serializeScratchDoc(next))
    return { markdown: docBody(next), fingerprint: stageFingerprint(docBody(next)), updatedAt: new Date().toISOString() }
  })
}

/** Saves the Brief as the body of `map.md` (title and header lines kept). */
export function writeBrief(repoPath: string, slug: string, markdown: string) {
  return writeDocBody(repoPath, slug, MAP_FILE, title => [`# Map: ${title}`, '', 'Label: wayfinder:map'], markdown)
}

/** Saves a stage document's body; approvals are untouched (they live in `state.json`). */
export async function writeStage(repoPath: string, slug: string, key: StageKey, markdown: string): Promise<StageRecord> {
  const { path, kind } = STAGE_FILES[key]
  const mapLink = path.includes('/') ? '../map.md' : 'map.md'
  const saved = await writeDocBody(repoPath, slug, path, title => [`# ${kind}: ${title}`, '', `Map: [map](${mapLink})`], markdown)
  return { key, docMarkdown: saved.markdown, fingerprint: saved.fingerprint, updatedAt: saved.updatedAt }
}

/** Read-modify-write of `state.json` under the feature lock; creates it on the first app write. */
export async function updateState(repoPath: string, slug: string, fn: (state: ScratchState) => ScratchState, init: { id?: string } = {}) {
  const dir = await featurePath(repoPath, slug)
  return withLock(dir, async () => {
    const current = await readState(dir)
      ?? { version: 1 as const, id: init.id ?? randomUUID(), risk: 'normal' as const, createdAt: new Date().toISOString(), approvals: {} }
    const next = fn(current)
    await writeInside(dir, STATE_FILE, `${JSON.stringify(next, null, 2)}\n`)
    return next
  })
}

/** Rewrites the title line of `map.md` (`# Map: <title>`), creating the map when missing. */
export async function setFeatureTitle(repoPath: string, slug: string, title: string) {
  const dir = await featurePath(repoPath, slug)
  const clean = title.replace(/\s+/g, ' ').trim()
  await withLock(dir, async () => {
    const doc = (await readDoc(dir, MAP_FILE))?.doc
    const next: ScratchDoc = doc?.headLines.length
      ? { ...doc, headLines: [`# Map: ${clean}`, ...doc.headLines.slice(1)] }
      : { headLines: [`# Map: ${clean}`, '', 'Label: wayfinder:map'], gap: '\n', body: doc?.body ?? '' }
    await writeInside(dir, MAP_FILE, serializeScratchDoc(next))
  })
}

/** Moves `.scratch/<slug>` to `.scratch/.archived/<slug>-<UTC stamp>` (hidden from listings, easy to restore). */
export async function archiveFeature(repoPath: string, slug: string, now = new Date()) {
  const dir = await featurePath(repoPath, slug)
  const { root } = await scratchRoot(repoPath)
  const archive = join(root, '.archived')
  return withLock(dir, async () => {
    if (!await assertRealDir(archive, '.scratch/.archived')) await mkdir(archive)
    const stamp = now.toISOString().replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '')
    const target = join(archive, `${slug}-${stamp}`)
    await rename(dir, target)
    return target
  })
}

function sourceRel(id: string) {
  if (!SOURCE_ID.test(id)) throw new ScratchError(`Invalid source id: ${id}`)
  return `sources/${id}.md`
}

export async function writeSourceFile(repoPath: string, slug: string, source: Source) {
  const rel = sourceRel(source.id)
  const dir = await featurePath(repoPath, slug)
  await withLock(dir, () => writeInside(dir, rel, serializeSourceFile(source)))
}

export async function removeSourceFile(repoPath: string, slug: string, id: string) {
  const rel = sourceRel(id)
  const dir = await featurePath(repoPath, slug)
  await withLock(dir, async () => {
    if (await readInside(dir, rel)) await rm(join(dir, rel))
  })
}
