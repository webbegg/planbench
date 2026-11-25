import { getSection } from './format'
import { issueSlug, type IssueInfo } from './issues'

/**
 * Implementation plan → `Type: task` tickets (the `/to-tickets` step), deterministic.
 * The plan's `## Tasks` section holds `### T1: title` blocks (full plan) or `- **T1:** text`
 * bullets (quick plan). A coding agent then works the tickets and sets each one's `Status:`.
 */
export interface PlanTask {
  /** `T1`, `T2`, … as written in the plan. */
  id: string
  title: string
  /** The task's own markdown, copied into the ticket verbatim. */
  body: string
  /** Task ids from the `Depends on:` line. */
  dependsOn: string[]
}

const BLOCK = /^###\s+(T\d+)\b\s*(?:[:.—–-]\s*)?(.*)$/i
const BULLET = /^[-*]\s+\*\*(T\d+):?\*\*:?\s*(.*)$/i
const DEPENDS = /\bDepends on:?\*{0,2}:?(.*)$/im
/** A field line with nothing after the label, e.g. `- **Outcome:**` from the template. */
const EMPTY_FIELD = /^\s*[-*]\s+\*\*[^*]+:\*\*\s*(?:\(.*\))?\s*$/

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim()

function taskIds(text: string) {
  return [...new Set([...text.matchAll(/\bT\d+\b/gi)].map(m => m[0].toUpperCase()))]
}

function dependsOn(body: string, self: string) {
  const line = DEPENDS.exec(body)?.[1] ?? ''
  return taskIds(line).filter(id => id !== self)
}

/** A block is unfilled when it has no title and every field line is still empty. */
function unfilled(title: string, body: string) {
  return !title && body.split('\n').every(line => !line.trim() || EMPTY_FIELD.test(line))
}

function fromBlocks(lines: string[]): PlanTask[] {
  const tasks: PlanTask[] = []
  let current: { id: string, title: string, lines: string[] } | undefined
  const flush = () => {
    if (!current) return
    const body = current.lines.join('\n').trim()
    if (!unfilled(current.title, body)) {
      tasks.push({ id: current.id, title: current.title || current.id, body, dependsOn: dependsOn(body, current.id) })
    }
    current = undefined
  }
  for (const line of lines) {
    const m = BLOCK.exec(line)
    if (m) {
      flush()
      current = { id: m[1]!.toUpperCase(), title: oneLine(m[2] ?? ''), lines: [] }
    } else if (/^#{1,3}\s/.test(line)) flush()
    else current?.lines.push(line)
  }
  flush()
  return tasks
}

function fromBullets(lines: string[]): PlanTask[] {
  const tasks: PlanTask[] = []
  let current: { id: string, lines: string[] } | undefined
  const flush = () => {
    if (!current) return
    const body = oneLine(current.lines.join(' '))
    const title = oneLine(body.split(/\b(?:Done when|Depends on):/i)[0]!.replace(/[.\s]+$/, ''))
    if (title) tasks.push({ id: current.id, title, body, dependsOn: dependsOn(body, current.id) })
    current = undefined
  }
  for (const line of lines) {
    const m = BULLET.exec(line)
    if (m) {
      flush()
      current = { id: m[1]!.toUpperCase(), lines: [m[2] ?? ''] }
    } else if (current && /^\s+\S/.test(line)) current.lines.push(line)
    else flush()
  }
  flush()
  return tasks
}

/** Tasks in the plan's `## Tasks` section, in order; the first occurrence of an id wins. */
export function parsePlanTasks(markdown: string): PlanTask[] {
  const section = getSection(markdown, 'Tasks')
  if (!section) return []
  const lines = section.split('\n')
  const found = lines.some(l => BLOCK.test(l)) ? fromBlocks(lines) : fromBullets(lines)
  const seen = new Set<string>()
  return found.filter(t => !seen.has(t.id) && seen.add(t.id))
}

const pad = (n: number) => String(n).padStart(2, '0')

export function renderTaskIssue(task: PlanTask, number: number, blockedBy: number[]) {
  const file = `issues/${pad(number)}-${issueSlug(task.title)}.md`
  const text = [
    `# ${task.id}: ${oneLine(task.title)}`, '',
    'Type: task',
    'Status: open',
    `Task: ${task.id}`,
    `Blocked by:${blockedBy.length ? ` ${blockedBy.map(pad).join(', ')}` : ''}`,
    'Source: plan',
    'Map: [map](../map.md)', '',
    '## Task', '',
    task.body, ''
  ].join('\n')
  return { file, text }
}

/** Untouched tickets from an earlier split: still open, nobody answered or commented. */
function replaceable(issue: IssueInfo) {
  return issue.source === 'plan' && !issue.answered && !issue.commented && (!issue.status || issue.status === 'open')
}

/**
 * Which ticket files splitting the plan removes and creates. A task that already has a ticket
 * someone touched (or wrote by hand, `Task: Tn`) keeps it; untouched plan tickets are rewritten
 * under their old number, and new ones are numbered after every existing ticket.
 */
export function planTaskIssues(existing: IssueInfo[], tasks: PlanTask[]) {
  const remove = existing.filter(replaceable).map(i => i.file)
  const keptIssues = existing.filter(i => !replaceable(i))
  const keptByTask = new Map(keptIssues.filter(i => i.task).map(i => [i.task!, i]))
  const oldNumber = new Map(existing.filter(replaceable).filter(i => i.task).map(i => [i.task!, i.number]))

  let next = Math.max(0, ...keptIssues.map(i => i.number), ...oldNumber.values()) + 1
  const used = new Set(keptIssues.map(i => i.number))
  const numberOf = new Map<string, number>()
  for (const task of tasks) {
    const kept = keptByTask.get(task.id)
    const reuse = oldNumber.get(task.id)
    const number = kept?.number ?? (reuse !== undefined && !used.has(reuse) ? reuse : next++)
    used.add(number)
    numberOf.set(task.id, number)
  }

  const create = tasks
    .filter(task => !keptByTask.has(task.id))
    .map(task => renderTaskIssue(task, numberOf.get(task.id)!, task.dependsOn.flatMap(id => numberOf.get(id) ?? [])))
  const kept = tasks.flatMap(task => keptByTask.get(task.id)?.file ?? [])
  return { remove, create, kept }
}
