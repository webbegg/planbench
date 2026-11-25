import type { StageEdit } from '#shared/types/stage-chat'

/** A contiguous run of top-level blocks `[start, end)` to be replaced by `markdown` (start === end inserts). */
export interface BlockHunk {
  start: number
  end: number
  markdown: string
  /** Indexes of the edits merged into this hunk. */
  edits: number[]
}

const SEP = '\n\n'

interface Span { from: number, to: number }

// Whitespace runs collapse to one space; `starts`/`ends` map each normalized char back to the source
function normalize(text: string) {
  let out = ''
  const starts: number[] = []
  const ends: number[] = []
  for (let i = 0; i < text.length;) {
    if (/\s/.test(text[i]!)) {
      let j = i
      while (j < text.length && /\s/.test(text[j]!)) j++
      out += ' '
      starts.push(i)
      ends.push(j)
      i = j
    } else {
      out += text[i]
      starts.push(i)
      ends.push(i + 1)
      i++
    }
  }
  return { out, starts, ends }
}

/** Exact match first, then a whitespace-insensitive one (models often reflow whitespace). */
export function findSpan(text: string, find: string): Span | undefined {
  const exact = text.indexOf(find)
  if (exact !== -1) return { from: exact, to: exact + find.length }
  const needle = normalize(find.trim()).out
  if (!needle) return undefined
  const hay = normalize(text)
  const i = hay.out.indexOf(needle)
  if (i === -1) return undefined
  return { from: hay.starts[i]!, to: hay.ends[i + needle.length - 1]! }
}

/**
 * Places find/replace edits on the document's top-level blocks (each block's own markdown).
 * Only the blocks an edit touches are rewritten, so untouched blocks never round-trip through
 * markdown. Edits that touch the same blocks merge into one hunk, applied in order.
 */
export function locateEdits(blocks: string[], edits: StageEdit[]): { hunks: BlockHunk[], failed: number[] } {
  const offsets: number[] = []
  let cursor = 0
  for (const block of blocks) {
    offsets.push(cursor)
    cursor += block.length + SEP.length
  }
  const joined = blocks.join(SEP)
  const groups: BlockHunk[] = []
  let append: BlockHunk | undefined
  const failed: number[] = []

  // Markdown of blocks [start, end), with already-edited groups substituted
  const region = (start: number, end: number) => {
    const parts: string[] = []
    for (let i = start; i < end;) {
      const group = groups.find(g => g.start === i)
      if (group) {
        if (group.markdown) parts.push(group.markdown)
        i = group.end
      } else {
        parts.push(blocks[i]!)
        i++
      }
    }
    return parts.join(SEP)
  }

  edits.forEach((edit, index) => {
    if (!edit.find.trim()) {
      if (!edit.replace.trim()) return
      append ??= { start: blocks.length, end: blocks.length, markdown: '', edits: [] }
      append.markdown = append.markdown ? `${append.markdown}${SEP}${edit.replace}` : edit.replace
      append.edits.push(index)
      return
    }
    const span = findSpan(joined, edit.find)
    let start: number
    let end: number
    if (span) {
      start = offsets.findLastIndex(o => o <= span.from)
      end = offsets.findLastIndex(o => o < span.to) + 1
    } else {
      // The text may only exist after an earlier edit to the same blocks
      const group = groups.find(g => findSpan(g.markdown, edit.find))
      if (!group) return failed.push(index)
      start = group.start
      end = group.end
    }
    const overlapping = groups.filter(g => g.start < end && start < g.end)
    start = Math.min(start, ...overlapping.map(g => g.start))
    end = Math.max(end, ...overlapping.map(g => g.end))
    const text = region(start, end)
    const at = findSpan(text, edit.find)
    if (!at) return failed.push(index)
    const merged: BlockHunk = {
      start,
      end,
      markdown: text.slice(0, at.from) + edit.replace + text.slice(at.to),
      edits: [...overlapping.flatMap(g => g.edits), index].sort((a, b) => a - b)
    }
    for (const g of overlapping) groups.splice(groups.indexOf(g), 1)
    groups.push(merged)
  })

  const hunks = groups.sort((a, b) => a.start - b.start)
  if (append) hunks.push(append)
  return { hunks, failed }
}

export interface DiffOp {
  type: 'eq' | 'del' | 'ins'
  text: string
}

/** Word-level diff (LCS over words and whitespace); within a change, deletions come before insertions. */
export function wordDiff(before: string, after: string): DiffOp[] {
  const a = before.split(/(\s+)/).filter(Boolean)
  const b = after.split(/(\s+)/).filter(Boolean)
  const n = a.length
  const m = b.length
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
    }
  }
  const ops: DiffOp[] = []
  let del = ''
  let ins = ''
  const flush = () => {
    if (del) ops.push({ type: 'del', text: del })
    if (ins) ops.push({ type: 'ins', text: ins })
    del = ins = ''
  }
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      flush()
      const last = ops.at(-1)
      if (last?.type === 'eq') last.text += a[i]
      else ops.push({ type: 'eq', text: a[i]! })
      i++
      j++
    } else if (j < m && (i === n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) {
      ins += b[j++]
    } else {
      del += a[i++]
    }
  }
  flush()
  return ops
}
