import type { Fragment, Node as PMNode } from '@tiptap/pm/model'
import { wordDiff } from './locate'

/** What to draw for a pending change, at real document positions. */
export type DiffSpec
  = | { kind: 'del-text', from: number, to: number }
    | { kind: 'ins-text', pos: number, text: string }
    | { kind: 'del-node', from: number, to: number }
    | { kind: 'ins-nodes', pos: number, nodes: PMNode[] }
    | { kind: 'changed-node', from: number, to: number }

// Each text char and each inline leaf is exactly one position, so string offsets are position offsets
function inlineText(node: PMNode) {
  let text = ''
  node.forEach((child) => {
    text += child.isText ? child.text! : '￼'.repeat(child.nodeSize)
  })
  return text
}

type Op = { type: 'eq', a: PMNode, b: PMNode } | { type: 'del', a: PMNode } | { type: 'ins', b: PMNode }

function diffChildren(a: PMNode[], b: PMNode[]): Op[] {
  const n = a.length
  const m = b.length
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = a[i]!.eq(b[j]!) ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
    }
  }
  const ops: Op[] = []
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && a[i]!.eq(b[j]!)) ops.push({ type: 'eq', a: a[i++]!, b: b[j++]! })
    else if (i < n && (j === m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) ops.push({ type: 'del', a: a[i++]! })
    else ops.push({ type: 'ins', b: b[j++]! })
  }
  return ops
}

function diffTextblock(a: PMNode, b: PMNode, pos: number, out: DiffSpec[]) {
  let offset = pos + 1
  let changed = false
  for (const op of wordDiff(inlineText(a), inlineText(b))) {
    if (op.type === 'eq') {
      offset += op.text.length
    } else if (op.type === 'del') {
      out.push({ kind: 'del-text', from: offset, to: offset + op.text.length })
      offset += op.text.length
      changed = true
    } else {
      out.push({ kind: 'ins-text', pos: offset, text: op.text.replace(/￼/g, '') })
      changed = true
    }
  }
  if (!changed || !a.sameMarkup(b)) out.push({ kind: 'changed-node', from: pos, to: pos + a.nodeSize })
}

// A changed child pair: same-type textblocks diff by word, same-type containers recurse
function diffPair(a: PMNode, b: PMNode, pos: number, out: DiffSpec[]) {
  if (a.isTextblock) return diffTextblock(a, b, pos, out)
  if (!a.sameMarkup(b)) out.push({ kind: 'changed-node', from: pos, to: pos + a.nodeSize })
  out.push(...diffFragments(a.content, b.content, pos + 1))
}

/**
 * Describes how `after` differs from `before` (the fragment that starts at `pos`), as text
 * and block changes to draw over the current document. Unchanged children produce nothing.
 */
export function diffFragments(before: Fragment, after: Fragment, pos: number): DiffSpec[] {
  const a: PMNode[] = []
  const b: PMNode[] = []
  before.forEach(n => a.push(n))
  after.forEach(n => b.push(n))
  const ops = diffChildren(a, b)
  const out: DiffSpec[] = []
  let cursor = pos
  for (let k = 0; k < ops.length;) {
    const op = ops[k]!
    if (op.type === 'eq') {
      cursor += op.a.nodeSize
      k++
      continue
    }
    // A run of deletions and insertions: pair each deleted node with the next inserted node of the
    // same type (diffed in place); inserted nodes skipped over are new, unmatched deletions are removed
    const dels: PMNode[] = []
    const inss: PMNode[] = []
    while (k < ops.length && ops[k]!.type !== 'eq') {
      const o = ops[k++]!
      if (o.type === 'del') dels.push(o.a)
      else if (o.type === 'ins') inss.push(o.b)
    }
    let next = 0
    for (const del of dels) {
      const match = inss.findIndex((n, q) => q >= next && n.type === del.type)
      if (match === -1) {
        out.push({ kind: 'del-node', from: cursor, to: cursor + del.nodeSize })
      } else {
        if (match > next) out.push({ kind: 'ins-nodes', pos: cursor, nodes: inss.slice(next, match) })
        diffPair(del, inss[match]!, cursor, out)
        next = match + 1
      }
      cursor += del.nodeSize
    }
    if (next < inss.length) out.push({ kind: 'ins-nodes', pos: cursor, nodes: inss.slice(next) })
  }
  return out
}
