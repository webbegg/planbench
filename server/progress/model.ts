import { PROGRESS_STATUSES } from '../../shared/types/progress'
import type { ProgressSnapshot, ProgressStatus, ProgressTask } from '../../shared/types/progress'

/** What a parser extracts from markdown; the caller adds source, path and mtime. */
export type ParsedProgress = Omit<ProgressSnapshot, 'source' | 'path' | 'updatedAt'>

const ALIASES: Record<string, ProgressStatus> = {
  pending: 'pending',
  todo: 'pending',
  in_progress: 'in_progress',
  wip: 'in_progress',
  done: 'done',
  blocked: 'blocked',
  dropped: 'dropped'
}

/** Normalizes a status word (`In Progress`, `wip`, `TODO`, ...); `undefined` when unknown. */
export function normalizeStatus(raw: string): ProgressStatus | undefined {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return ALIASES[key]
}

export function countTasks(tasks: ProgressTask[]): Record<ProgressStatus, number> {
  const counts = Object.fromEntries(PROGRESS_STATUSES.map(s => [s, 0])) as Record<ProgressStatus, number>
  for (const t of tasks) counts[t.status]++
  return counts
}

export interface MarkdownSections {
  /** Text of the first `# ` heading. */
  title?: string
  /** Lines of each `## ` section, keyed by its lowercased heading. */
  sections: Map<string, string[]>
}

/** Splits markdown into its title and `## ` sections (first occurrence wins). */
export function splitSections(md: string): MarkdownSections {
  let title: string | undefined
  const sections = new Map<string, string[]>()
  let current: string[] | undefined
  for (const line of md.split(/\r?\n/)) {
    const h1 = /^#\s+(.+?)\s*#*\s*$/.exec(line)
    if (h1) {
      title ??= h1[1]
      current = undefined
      continue
    }
    const h2 = /^##\s+(.+?)\s*#*\s*$/.exec(line)
    if (h2) {
      const key = h2[1]!.toLowerCase()
      if (sections.has(key)) {
        current = undefined
      } else {
        current = []
        sections.set(key, current)
      }
      continue
    }
    current?.push(line)
  }
  return { title, sections }
}

/** Top-level `- ` / `* ` bullets of a section, continuation lines joined. */
export function bullets(lines: string[] | undefined): string[] {
  const out: string[] = []
  for (const line of lines ?? []) {
    const m = /^[-*]\s+(.*)$/.exec(line)
    if (m) {
      out.push(m[1]!.trim())
    } else if (out.length && /^\s+\S/.test(line)) {
      out[out.length - 1] += ` ${line.trim()}`
    }
  }
  return out
}
