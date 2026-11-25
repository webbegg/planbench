import { lstatSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { lstat, mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Notebook, Source } from '../../shared/types/notebook'
import type { StageState } from '../../shared/types/stages'
import { STAGE_INFO } from '../../shared/utils/stages'

/**
 * Deterministic writer for the `intent/<slug>/context/` part of an INTENT pack.
 * It writes into the user's real repository, so it only ever touches files it owns:
 * `context/notebook.md`, `context/sources.md`, `context/.generated` and
 * `context/sources/<uuid>.md`. Agent-written and user files are never modified.
 */

export class IntentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IntentError'
  }
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Snapshot filenames the writer considers its own (and may remove when stale). */
const SNAPSHOT_RE = /^[0-9a-f-]{36}\.md$/
const META_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const RESERVED_KEYS = new Set(['id', 'type', 'title', 'url', 'fetched_at'])

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/** Throws if `path` exists as anything other than a real directory (symlinks included). */
function assertRealDirOrMissing(path: string): void {
  const st = lstatOrNull(path)
  if (!st) return
  if (st.isSymbolicLink()) throw new IntentError(`Refusing to write through a symlink: ${path}`)
  if (!st.isDirectory()) throw new IntentError(`Expected a directory: ${path}`)
}

/** Absolute `<repoPath>/intent/<slug>`, validated against traversal and symlinks. */
export function intentDir(repoPath: string, slug: string): string {
  if (typeof repoPath !== 'string' || !isAbsolute(repoPath)) {
    throw new IntentError('repoPath must be an absolute path')
  }
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
    throw new IntentError(`Invalid notebook slug: ${JSON.stringify(slug)}`)
  }
  const root = resolve(repoPath, 'intent')
  const dir = resolve(root, slug)
  const rel = relative(root, dir)
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.includes(sep)) {
    throw new IntentError('Intent directory escapes <repoPath>/intent/')
  }
  for (const p of [root, dir, join(dir, 'context'), join(dir, 'context', 'sources')]) {
    assertRealDirOrMissing(p)
  }
  return dir
}

function yamlScalar(value: unknown): string | null {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'boolean') return String(value)
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/** One normalized snapshot: YAML frontmatter, markdown body, optional AI summary. */
export function renderSourceFile(source: Source): string {
  const front: string[] = [
    `id: ${JSON.stringify(source.id)}`,
    `type: ${JSON.stringify(source.type)}`,
    `title: ${JSON.stringify(source.title)}`
  ]
  if (source.url) front.push(`url: ${JSON.stringify(source.url)}`)
  front.push(`fetched_at: ${JSON.stringify(source.fetchedAt)}`)
  for (const [key, value] of Object.entries(source.meta ?? {})) {
    if (!META_KEY_RE.test(key) || RESERVED_KEYS.has(key)) continue
    const scalar = yamlScalar(value)
    if (scalar !== null) front.push(`${key}: ${scalar}`)
  }
  let out = `---\n${front.join('\n')}\n---\n\n${source.markdown.trim()}\n`
  if (source.summary?.trim()) out += `\n## AI summary\n\n${source.summary.trim()}\n`
  return out
}

function cell(value: string | undefined): string {
  return (value ?? '').replace(/\r?\n|\r/g, ' ').replace(/\|/g, '\\|').trim()
}

/** `context/sources.md`: index table plus the citation convention. */
export function renderSourcesIndex(sources: Source[]): string {
  const lines = [
    '# Sources',
    '',
    'Snapshots of every resource collected in the notebook, normalized to markdown in `sources/<id>.md`.',
    '',
    'Citation convention: the notebook and the generated INTENT docs cite a resource as `[src:<id>]`,',
    'where `<id>` is the id in the first column; open `sources/<id>.md` for its full content.',
    '',
    '| id | type | title | url | fetched_at |',
    '| --- | --- | --- | --- | --- |'
  ]
  for (const s of sources) {
    lines.push(`| [src:${s.id}](sources/${s.id}.md) | ${cell(s.type)} | ${cell(s.title)} | ${cell(s.url)} | ${cell(s.fetchedAt)} |`)
  }
  if (!sources.length) lines.push('', '_No sources yet._')
  return lines.join('\n') + '\n'
}

/** Pushes ATX headings down `levels` (max h6) so a document nests under a section; code fences are left alone. */
function demoteHeadings(markdown: string, levels: number): string {
  let fence: string | undefined
  return markdown.split('\n').map((line) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker.startsWith(fence)) fence = undefined
      return line
    }
    if (fence) return line
    return line.replace(/^(#{1,6})(?=\s|$)/, hashes => '#'.repeat(Math.min(6, hashes.length + levels)))
  }).join('\n')
}

function stageStatusLine(stage: StageState): string {
  const fp = stage.record ? ` · fingerprint ${stage.record.fingerprint.slice(0, 12)}` : ''
  if (stage.status === 'approved') return `Status: approved${fp}`
  if (stage.status === 'draft') return `Status: draft (not approved)${fp}`
  if (stage.status === 'changed') return `Status: changed since approval (not approved)${fp}`
  return `Status: stale, an upstream stage changed after approval (not approved)${fp}`
}

/**
 * `context/notebook.md`: the Brief (the user's own notes) followed by every written
 * planning stage, each labelled with its approval status and content fingerprint.
 */
export function renderNotebookFile(notebook: Notebook, stages: StageState[] = []): string {
  const title = notebook.title.replace(/\s+/g, ' ').trim() || 'Untitled notebook'
  const body = notebook.docMarkdown?.trim() || '_The notebook has no notes yet._'
  const written = stages.filter(s => s.status !== 'empty' && s.record?.docMarkdown.trim())
  if (!written.length) return `# ${title}\n\n${body}\n`
  const parts = [`# ${title}`, '## Brief', demoteHeadings(body, 2)]
  for (const stage of written) {
    parts.push(`## Stage: ${STAGE_INFO[stage.key].label}`, stageStatusLine(stage), demoteHeadings(stage.record!.docMarkdown.trim(), 2))
  }
  return parts.join('\n\n') + '\n'
}

/** Writes via `<file>.tmp` + rename; the tmp is created exclusively so a planted symlink is never followed. */
async function atomicWrite(file: string, content: string): Promise<void> {
  const tmp = `${file}.tmp`
  await unlink(tmp).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err
  })
  await writeFile(tmp, content, { encoding: 'utf8', flag: 'wx' })
  await rename(tmp, file)
}

export interface WriteIntentContextInput {
  repoPath: string
  notebook: Notebook
  sources: Source[]
  /** Planning stage states (from the notebook store); written stages are appended to `notebook.md`. */
  stages?: StageState[]
}

export interface WriteIntentContextResult {
  /** Absolute intent directory. */
  dir: string
  /** Files written, relative to `dir`. */
  written: string[]
  /** Stale snapshots removed, relative to `dir`. */
  removed: string[]
}

export async function writeIntentContext(input: WriteIntentContextInput): Promise<WriteIntentContextResult> {
  const { repoPath, notebook, sources, stages } = input
  // Validate everything before touching the filesystem
  const ids = new Set<string>()
  for (const s of sources) {
    if (typeof s.id !== 'string' || !UUID_RE.test(s.id)) {
      throw new IntentError(`Invalid source id: ${JSON.stringify(s.id)}`)
    }
    if (ids.has(s.id)) throw new IntentError(`Duplicate source id: ${s.id}`)
    ids.add(s.id)
  }
  const dir = intentDir(repoPath, notebook.slug)
  // The repo itself must already exist (it may be a symlink; nothing below it may be)
  const repoStat = await stat(repoPath).catch(() => null)
  if (!repoStat?.isDirectory()) throw new IntentError(`Repository not found: ${repoPath}`)
  const sourcesDir = join(dir, 'context', 'sources')

  await mkdir(sourcesDir, { recursive: true })
  // Re-check after mkdir: nothing on the path may have become a symlink
  intentDir(repoPath, notebook.slug)

  const files: Array<[string, string]> = [
    ['context/notebook.md', renderNotebookFile(notebook, stages)],
    ['context/sources.md', renderSourcesIndex(sources)],
    ...sources.map(s => [`context/sources/${s.id}.md`, renderSourceFile(s)] as [string, string])
  ]
  const owned = [...files.map(([rel]) => rel), 'context/.generated']
  files.push(['context/.generated', [
    '# Files owned by the artifactos intent writer; they are overwritten on every build.',
    '# Everything else in this folder (INTENT.md, spec.md, codebase.md, ...) is left untouched.',
    ...owned,
    ''
  ].join('\n')])

  const written: string[] = []
  for (const [rel, content] of files) {
    await atomicWrite(join(dir, rel), content)
    written.push(rel)
  }

  const removed: string[] = []
  for (const name of (await readdir(sourcesDir)).sort()) {
    if (!SNAPSHOT_RE.test(name) || ids.has(name.slice(0, -3))) continue
    const path = join(sourcesDir, name)
    const st = await lstat(path)
    if (!st.isFile() && !st.isSymbolicLink()) continue
    await unlink(path)
    removed.push(`context/sources/${name}`)
  }

  return { dir, written, removed }
}
