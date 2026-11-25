import type { ProgressTask } from '../../shared/types/progress'
import { bullets, countTasks, normalizeStatus, splitSections } from './model'
import type { ParsedProgress } from './model'

/**
 * artifactos-progress v1: `intent/<slug>/progress.md`, the file any harness updates.
 *
 *   # Progress: <feature title>
 *   <!-- artifactos-progress v1 -->
 *   ## Tasks
 *   | id | task | status | spec | evidence |
 *   ## Log
 *   - <ISO time> <task id> <what happened>
 */
export const PROGRESS_MARKER = '<!-- artifactos-progress v1 -->'
export const PROGRESS_FILE = 'progress.md'

/** Splits a table row on unescaped pipes; `\|` becomes a literal pipe. */
function splitRow(line: string): string[] {
  const cells: string[] = []
  let cell = ''
  const body = line.trim().replace(/^\|/, '')
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '\\' && body[i + 1] === '|') {
      cell += '|'
      i++
    } else if (ch === '|') {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell.trim()) cells.push(cell.trim())
  return cells
}

const isRow = (line: string) => line.trim().startsWith('|')
const isSeparator = (line: string) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line.trim())

const COLUMNS: Record<string, keyof ProgressTask> = {
  id: 'id',
  task: 'title',
  title: 'title',
  status: 'status',
  spec: 'spec',
  specs: 'spec',
  evidence: 'evidence',
  note: 'note',
  notes: 'note'
}

export function parseProgressMarkdown(md: string): ParsedProgress {
  const { title, sections } = splitSections(md)
  const warnings: string[] = []
  const tasks: ProgressTask[] = []

  const lines = sections.get('tasks') ?? []
  const start = lines.findIndex(isRow)
  if (start === -1 || !isSeparator(lines[start + 1] ?? '')) {
    warnings.push('No tasks table found under "## Tasks"')
  } else {
    const header = splitRow(lines[start]!).map(h => COLUMNS[h.toLowerCase()])
    for (const line of lines.slice(start + 2)) {
      if (!isRow(line)) break
      const cells = splitRow(line)
      const row: Partial<Record<keyof ProgressTask, string>> = {}
      header.forEach((key, i) => {
        if (key && cells[i]) row[key] ??= cells[i]
      })
      if (!row.id) continue
      const rawStatus = row.status ?? ''
      let status = normalizeStatus(rawStatus)
      if (!status) {
        warnings.push(`${row.id}: unknown status "${rawStatus}", shown as pending`)
        status = 'pending'
      }
      tasks.push({
        id: row.id,
        title: row.title ?? '',
        status,
        ...(row.spec && { spec: row.spec }),
        ...(row.evidence && { evidence: row.evidence }),
        ...(row.note && { note: row.note })
      })
    }
  }

  return {
    title: title?.replace(/^Progress:\s*/i, ''),
    tasks,
    log: bullets(sections.get('log')),
    warnings,
    counts: countTasks(tasks)
  }
}

function cell(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()
}

/** Starter `progress.md` with one placeholder task. */
export function renderProgressTemplate(title: string): string {
  return [
    `# Progress: ${title.replace(/\s+/g, ' ').trim()}`,
    PROGRESS_MARKER,
    '',
    '## Tasks',
    '| id | task | status | spec | evidence |',
    '| --- | --- | --- | --- | --- |',
    `| T1 | ${cell('First task')} | pending | | |`,
    '',
    '## Log',
    ''
  ].join('\n')
}
