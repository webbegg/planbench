import { isAbsolute, join, normalize } from 'node:path'
import type { Source, SourceType } from '../../shared/types/notebook'

/**
 * Plain-text formats of the mattpocock/skills local tracker (`.scratch/<feature>/`).
 *
 * A scratch doc is a `# <title>` line, optional `Key: value` header lines right
 * after it (blank lines allowed in between), then a markdown body. Everything the
 * app does not change is kept byte for byte, so files written by the skills (or by
 * hand) survive an app save.
 */
export interface ScratchDoc {
  /** Title line plus the header block; empty when the doc has no `# ` title. */
  headLines: string[]
  /** Newlines between the head and the body. */
  gap: string
  body: string
}

const FIELD = /^([A-Za-z][A-Za-z0-9 _-]{0,30}):(?: (.*))?$/
const TITLE_KINDS = /^(?:Map|Spec|PRD|Design|Plan|Research|Brief|Ticket|Issue): /
const FENCE = /^\s*(?:```|~~~)/
const HEADING = /^## (.+?)\s*$/

export function parseScratchDoc(text: string): ScratchDoc {
  const lines = text.split('\n')
  if (!lines[0]?.startsWith('# ')) return splitGap([], text)
  let i = 1
  while (i < lines.length && lines[i] === '' && i + 1 < lines.length) i++
  let end = i
  while (end < lines.length && FIELD.test(lines[end]!)) end++
  const headEnd = end > i ? end : 1
  return splitGap(lines.slice(0, headEnd), lines.slice(headEnd).join('\n'))
}

function splitGap(headLines: string[], rest: string): ScratchDoc {
  const body = rest.replace(/^\n+/, '')
  return { headLines, gap: rest.slice(0, rest.length - body.length), body }
}

export function serializeScratchDoc(doc: ScratchDoc): string {
  return doc.headLines.length ? `${doc.headLines.join('\n')}\n${doc.gap}${doc.body}` : doc.gap + doc.body
}

function rawTitle(doc: ScratchDoc) {
  return doc.headLines[0]?.slice(2).trim()
}

/** Title without the skills' kind prefix (`# Map: x` → `x`). */
export function docTitle(doc: ScratchDoc): string | undefined {
  return rawTitle(doc)?.replace(TITLE_KINDS, '')
}

function fieldIndex(doc: ScratchDoc, key: string) {
  const wanted = key.toLowerCase()
  return doc.headLines.findIndex((line, i) => i > 0 && FIELD.exec(line)?.[1]!.toLowerCase() === wanted)
}

export function getField(doc: ScratchDoc, key: string): string | undefined {
  const i = fieldIndex(doc, key)
  return i < 0 ? undefined : (FIELD.exec(doc.headLines[i]!)![2] ?? '').trim()
}

/** Sets a header field in place, or appends it after the last one. Needs a title line. */
export function setField(doc: ScratchDoc, key: string, value: string): ScratchDoc {
  if (!doc.headLines.length) throw new Error('A scratch doc needs a title before it can have header fields')
  const clean = value.replace(/\s+/g, ' ').trim()
  const i = fieldIndex(doc, key)
  const headLines = [...doc.headLines]
  if (i >= 0) {
    headLines[i] = `${FIELD.exec(headLines[i]!)![1]}:${clean ? ` ${clean}` : ''}`
    return { ...doc, headLines }
  }
  const line = `${key}:${clean ? ` ${clean}` : ''}`
  if (headLines.length > 1) return { ...doc, headLines: [...headLines, line] }
  return { headLines: [headLines[0]!, '', line], gap: doc.gap || '\n', body: doc.body }
}

export function docBody(doc: ScratchDoc): string {
  return doc.body
}

/** Replaces the body (normalized to one trailing newline); the head is untouched. */
export function setDocBody(doc: ScratchDoc, body: string): ScratchDoc {
  const trimmed = body.replace(/\r\n?/g, '\n').trim()
  return { ...doc, gap: doc.headLines.length ? doc.gap || '\n' : '', body: trimmed ? `${trimmed}\n` : '' }
}

/** Line indexes of `## ` headings outside code fences. */
function headingLines(lines: string[]) {
  const found: { index: number, heading: string }[] = []
  let fenced = false
  lines.forEach((line, index) => {
    if (FENCE.test(line)) fenced = !fenced
    else if (!fenced) {
      const m = HEADING.exec(line)
      if (m) found.push({ index, heading: m[1]! })
    }
  })
  return found
}

function findSection(lines: string[], heading: string) {
  const all = headingLines(lines)
  const at = all.findIndex(h => h.heading.toLowerCase() === heading.toLowerCase())
  if (at < 0) return undefined
  return { start: all[at]!.index, end: all[at + 1]?.index ?? lines.length }
}

/** Trimmed content of a `## heading` section (case-insensitive), or undefined. */
export function getSection(body: string, heading: string): string | undefined {
  const lines = body.split('\n')
  const found = findSection(lines, heading)
  return found && lines.slice(found.start + 1, found.end).join('\n').trim()
}

/** Replaces one section's content (other bytes untouched), or appends the section. */
export function setSection(body: string, heading: string, content: string): string {
  const lines = body.split('\n')
  const found = findSection(lines, heading)
  const inner = content.trim()
  if (!found) {
    const base = body.trimEnd()
    return `${base ? `${base}\n\n` : ''}## ${heading}\n\n${inner}\n`
  }
  lines.splice(found.start + 1, found.end - found.start - 1, '', ...(inner ? inner.split('\n') : []), '')
  return lines.join('\n')
}

const HEADING_LINE = /^#{1,6}\s+\S/

const CODE_FENCE = /^\s*(?:`{3,}|~{3,})/

/**
 * Standalone `<!-- -->` blocks (nothing else on their lines, outside code fences) with the heading
 * line above them (undefined at the top). A line such as `<!-- todo --> see below` is text, not a block.
 */
function commentBlocks(body: string) {
  const lines = body.split('\n')
  const blocks: { anchor?: string, lines: string[] }[] = []
  let anchor: string | undefined
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (CODE_FENCE.test(line)) inFence = !inFence
    if (inFence) continue
    if (HEADING_LINE.test(line)) anchor = line
    if (!line.startsWith('<!--')) continue
    const close = line.indexOf('-->', 4)
    if (close >= 0) {
      // One-line comment: only when it is the whole line
      if (close === line.length - 3) blocks.push({ anchor, lines: [lines[i]!] })
      continue
    }
    let end = i + 1
    while (end < lines.length && !lines[end]!.includes('-->')) end++
    if (end === lines.length) break
    // Multi-line comment: its closing line must end with the `-->`
    if (lines[end]!.trimEnd().endsWith('-->') && lines[end]!.indexOf('-->') === lines[end]!.trimEnd().length - 3) {
      blocks.push({ anchor, lines: lines.slice(i, end + 1) })
    }
    i = end
  }
  return blocks
}

/**
 * The rich-text editor drops HTML comments, so a save would delete guidance comments such as the
 * one under "Decisions so far". Puts back each comment line of `previous` that `next` lacks, under
 * the same heading; comments whose heading was removed stay removed.
 */
export function keepCommentLines(previous: string, next: string): string {
  const missing = commentBlocks(previous).filter(block => !next.includes(block.lines.join('\n')))
  if (!missing.length) return next
  const lines = next.split('\n')
  const byAnchor = new Map<string | undefined, string[][]>()
  for (const block of missing) byAnchor.set(block.anchor, [...(byAnchor.get(block.anchor) ?? []), block.lines])
  // Bottom-up, so earlier insert positions stay valid
  const inserts = [...byAnchor.entries()]
    .map(([anchor, blocks]) => ({ at: anchor === undefined ? -1 : lines.findIndex(l => l.trim() === anchor), anchor, blocks }))
    .filter(i => i.anchor === undefined || i.at >= 0)
    .sort((a, b) => b.at - a.at)
  for (const { at, blocks } of inserts) {
    const comment = blocks.flatMap((b, i) => (i ? ['', ...b] : b))
    // Exactly one blank line on each side, however many the editor left there
    let blanks = 0
    while (at + 1 + blanks < lines.length && lines[at + 1 + blanks]!.trim() === '') blanks++
    lines.splice(at + 1, blanks, ...(at < 0 ? [] : ['']), ...comment, '')
  }
  return lines.join('\n')
}

const SOURCE_TYPES: SourceType[] = ['note', 'url', 'pdf', 'github', 'jira']
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim()

/** `sources/<id>.md`: header fields, `## Summary`, then `## Content` (always last). */
export function serializeSourceFile(source: Source): string {
  const head = [`# ${oneLine(source.title)}`, '', `Type: ${source.type}`]
  if (source.url) head.push(`URL: ${oneLine(source.url)}`)
  head.push(`Fetched: ${source.fetchedAt}`)
  if (Object.keys(source.meta).length) head.push(`Meta: ${JSON.stringify(source.meta)}`)
  const parts = [head.join('\n')]
  if (source.summary?.trim()) parts.push(`## Summary\n\n${source.summary.trim()}`)
  parts.push(`## Content\n\n${source.markdown}`)
  return `${parts.join('\n\n')}\n`
}

export function parseSourceFile(text: string, id: string, notebookId: string): Source {
  const doc = parseScratchDoc(text)
  const type = getField(doc, 'Type') as SourceType
  if (!SOURCE_TYPES.includes(type)) throw new Error(`Unknown source type: ${type}`)
  const lines = doc.body.split('\n')
  const content = headingLines(lines).find(h => h.heading === 'Content')
  const before = content ? lines.slice(0, content.index).join('\n') : doc.body
  const markdown = content ? lines.slice(content.index + 2).join('\n').replace(/\n$/, '') : ''
  let meta: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(getField(doc, 'Meta') || '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) meta = parsed
  } catch { /* unreadable meta is dropped */ }
  const url = getField(doc, 'URL')
  const summary = getSection(before, 'Summary')
  return {
    id,
    notebookId,
    type,
    ...(url && { url }),
    title: rawTitle(doc) ?? id,
    markdown,
    meta,
    ...(summary && { summary }),
    fetchedAt: getField(doc, 'Fetched') || new Date(0).toISOString()
  }
}

/** Folder name of a feature under `.scratch/`: lowercase, no traversal, no dotfiles. */
export function isFeatureSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(value) && !value.includes('..')
}

/** Absolute `<repo>/.scratch/<slug>` (lexical check only; the fs store also rejects symlinks). */
export function featureDir(repoPath: string, slug: string): string {
  if (!isAbsolute(repoPath)) throw new Error('repoPath must be absolute')
  if (!isFeatureSlug(slug)) throw new Error(`Invalid feature folder name: ${slug}`)
  return join(normalize(repoPath), '.scratch', slug)
}
