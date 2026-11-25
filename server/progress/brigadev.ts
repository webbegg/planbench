import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'
import type { ProgressSpec, ProgressStatus, ProgressTask } from '../../shared/types/progress'
import { bullets, countTasks, normalizeStatus, splitSections } from './model'
import type { ParsedProgress } from './model'

/**
 * Adapter for brigadev feature docs (`~/.brigadev/<project>/tasks/<feature>.md`):
 *
 *   - T<n> [S1,S2] <route>: <text>. Status: <status> (<evidence>)
 *   - T<n> [S1] <route> — <status>
 */

export const MAX_LOG_ENTRIES = 50

/** Default folder brigadev docs must live in: `~/.brigadev`. */
export function defaultBrigadevRoot(): string {
  return join(homedir(), '.brigadev')
}

export class ProgressDocError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProgressDocError'
  }
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/**
 * Checks that `path` is an absolute `.md` file whose realpath stays inside `root`
 * (symlinks resolved) and returns that realpath. Throws `ProgressDocError` otherwise.
 */
export async function resolveBrigadevDoc(path: string, root: string = defaultBrigadevRoot()): Promise<string> {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) {
    throw new ProgressDocError('progressDoc must be an absolute path')
  }
  if (!normalize(path).toLowerCase().endsWith('.md')) throw new ProgressDocError('progressDoc must be a .md file')
  const realRoot = await realpath(root).catch(() => undefined)
  if (!realRoot) throw new ProgressDocError(`progressDoc root does not exist: ${root}`)
  const real = await realpath(path).catch(() => undefined)
  if (!real) throw new ProgressDocError('progressDoc must be an existing file')
  if (!isInside(realRoot, real) || !real.toLowerCase().endsWith('.md')) {
    throw new ProgressDocError(`progressDoc must be a .md file inside ${root}`)
  }
  const info = await stat(real).catch(() => undefined)
  if (!info?.isFile()) throw new ProgressDocError('progressDoc must be an existing file')
  return real
}

const TASK_RE = /^(T\d+)\s+\[([^\]]*)\]\s*(.*)$/
const STATUS_WORD_RE = /\b(done|pending|in[ _]progress|blocked|dropped)\b/i
const ROUTE_RE = /^([a-z][\w-]*(?:\s*\([^)]*\))?)\s*:\s*/i
const SPEC_RE = /^(S\d+)\s*:\s*(.*)$/

function trimEvidence(text: string): string | undefined {
  return text.replace(/^[\s.,;:]+/, '').trim() || undefined
}

function parseTaskLine(line: string, warnings: string[]): ProgressTask | undefined {
  const m = TASK_RE.exec(line)
  if (!m) return undefined
  const [, id, specRaw, rest] = m as unknown as [string, string, string, string]

  // Split the line into the task text and the part that holds the status
  let head = rest
  let tail: string | undefined
  const statusAt = rest.search(/\bStatus\s*:/i)
  if (statusAt !== -1) {
    head = rest.slice(0, statusAt)
    tail = rest.slice(statusAt).replace(/^Status\s*:/i, '')
  } else {
    const dash = rest.lastIndexOf(' — ')
    if (dash !== -1) {
      head = rest.slice(0, dash)
      tail = rest.slice(dash + 3)
    }
  }

  let status: ProgressStatus = 'pending'
  let evidence: string | undefined
  const word = tail !== undefined ? STATUS_WORD_RE.exec(tail) : null
  if (word && tail !== undefined) {
    status = normalizeStatus(word[1]!) ?? 'pending'
    evidence = trimEvidence(tail.slice(word.index + word[0].length))
  } else {
    warnings.push(`${id}: no status found, shown as pending`)
  }

  head = head.trim()
  const route = ROUTE_RE.exec(head)
  const title = (route ? head.slice(route[0].length) : head).trim().replace(/\.$/, '')
  const specs = specRaw.match(/S\d+/g)

  return {
    id,
    title,
    status,
    ...(specs && { spec: specs.join(',') }),
    ...(evidence && { evidence }),
    ...(route && { note: route[1] })
  }
}

export function parseBrigadevFeatureDoc(md: string): ParsedProgress {
  const { title, sections } = splitSections(md)
  const warnings: string[] = []

  const tasks: ProgressTask[] = []
  if (!sections.has('tasks')) warnings.push('No "## Tasks" section found')
  for (const line of bullets(sections.get('tasks'))) {
    const task = parseTaskLine(line, warnings)
    if (task) tasks.push(task)
  }

  const specs: ProgressSpec[] = []
  for (const line of bullets(sections.get('specs'))) {
    const m = SPEC_RE.exec(line)
    if (m) specs.push({ id: m[1]!, text: m[2]!.trim() })
  }

  return {
    title,
    tasks,
    log: bullets(sections.get('log')).slice(-MAX_LOG_ENTRIES),
    warnings,
    counts: countTasks(tasks),
    specs
  }
}
