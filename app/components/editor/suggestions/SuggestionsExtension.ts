import { Extension } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { DOMSerializer, Fragment } from '@tiptap/pm/model'
import type { Node as PMNode, Schema } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorView } from '@tiptap/pm/view'
import type { StageEdit } from '#shared/types/stage-chat'
import { diffFragments } from './diff'
import { locateEdits } from './locate'

/**
 * A pending AI change: replace the top-level blocks `[from, to)` (currently `original`) with
 * `nodes`. It lives only in plugin state and is drawn with decorations, so unaccepted text is
 * never part of the document, its markdown, its fingerprint or the INTENT export.
 */
export interface Suggestion {
  id: string
  /** The chat message that proposed it. */
  group: string
  from: number
  to: number
  original: Fragment
  nodes: PMNode[]
}

interface PluginStateValue {
  suggestions: Suggestion[]
  decorations: DecorationSet
}

type Meta = { type: 'set', suggestions: Suggestion[] } | { type: 'remove', ids: string[] }

export const suggestionsKey = new PluginKey<PluginStateValue>('stageSuggestions')

export function getSuggestions(state: EditorState): Suggestion[] {
  return suggestionsKey.getState(state)?.suggestions ?? []
}

// Keeps a suggestion only while the blocks it rewrites are exactly as they were proposed against
function mapSuggestions(suggestions: Suggestion[], tr: Transaction): Suggestion[] {
  if (!tr.docChanged) return suggestions
  return suggestions.flatMap((s) => {
    const from = tr.mapping.map(s.from, 1)
    const to = Math.max(from, tr.mapping.map(s.to, -1))
    return tr.doc.slice(from, to).content.eq(s.original) ? [{ ...s, from, to }] : []
  })
}

function controls(suggestion: Suggestion) {
  return (view: EditorView) => {
    const bar = document.createElement('div')
    bar.className = 'suggest-controls'
    bar.contentEditable = 'false'
    bar.dataset.suggestion = suggestion.id
    const label = document.createElement('span')
    label.textContent = 'AI suggestion'
    bar.append(label)
    for (const [action, text] of [['accept', 'Accept'], ['reject', 'Reject']] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = text
      button.dataset.action = action
      button.addEventListener('mousedown', e => e.preventDefault())
      button.addEventListener('click', () => {
        const tr = action === 'accept' ? acceptTr(view.state, [suggestion.id]) : rejectTr(view.state, [suggestion.id])
        if (tr) view.dispatch(tr)
      })
      bar.append(button)
    }
    return bar
  }
}

function buildDecorations(doc: PMNode, schema: Schema, suggestions: Suggestion[]) {
  const decorations: Decoration[] = []
  for (const s of suggestions) {
    decorations.push(Decoration.widget(s.from, controls(s), { side: -1, key: `ctl-${s.id}`, ignoreSelection: true, stopEvent: () => true }))
    diffFragments(s.original, Fragment.from(s.nodes), s.from).forEach((spec, i) => {
      const key = `${s.id}-${i}`
      if (spec.kind === 'del-text') {
        decorations.push(Decoration.inline(spec.from, spec.to, { class: 'suggest-del' }))
      } else if (spec.kind === 'del-node') {
        decorations.push(Decoration.node(spec.from, spec.to, { class: 'suggest-del-block' }))
      } else if (spec.kind === 'changed-node') {
        decorations.push(Decoration.node(spec.from, spec.to, { class: 'suggest-changed' }))
      } else if (spec.kind === 'ins-text') {
        decorations.push(Decoration.widget(spec.pos, () => {
          const span = document.createElement('span')
          span.className = 'suggest-ins'
          span.textContent = spec.text
          return span
        }, { side: 1, key, marks: [] }))
      } else {
        decorations.push(Decoration.widget(spec.pos, () => {
          const wrap = document.createElement('div')
          wrap.className = 'suggest-ins-block'
          wrap.contentEditable = 'false'
          wrap.append(DOMSerializer.fromSchema(schema).serializeFragment(Fragment.from(spec.nodes)))
          return wrap
        }, { side: 1, key, ignoreSelection: true }))
      }
    })
  }
  return DecorationSet.create(doc, decorations)
}

/** Applies the given suggestions to the document (later ones first, so earlier positions hold). */
export function acceptTr(state: EditorState, ids: string[]) {
  const chosen = getSuggestions(state).filter(s => ids.includes(s.id)).sort((a, b) => b.from - a.from)
  if (!chosen.length) return undefined
  const tr = state.tr
  for (const s of chosen) {
    if (s.nodes.length) tr.replaceWith(s.from, s.to, s.nodes)
    else tr.delete(s.from, s.to)
  }
  return tr.setMeta(suggestionsKey, { type: 'remove', ids: chosen.map(s => s.id) } satisfies Meta)
}

export function rejectTr(state: EditorState, ids: string[]) {
  return state.tr.setMeta(suggestionsKey, { type: 'remove', ids } satisfies Meta).setMeta('addToHistory', false)
}

export function setSuggestionsTr(state: EditorState, suggestions: Suggestion[]) {
  return state.tr.setMeta(suggestionsKey, { type: 'set', suggestions } satisfies Meta).setMeta('addToHistory', false)
}

export function suggestionsPlugin(onChange?: (suggestions: Suggestion[]) => void) {
  return new Plugin<PluginStateValue>({
    key: suggestionsKey,
    state: {
      init: (_, state) => ({ suggestions: [], decorations: DecorationSet.create(state.doc, []) }),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(suggestionsKey) as Meta | undefined
        let suggestions = mapSuggestions(prev.suggestions, tr)
        if (meta?.type === 'set') suggestions = meta.suggestions
        else if (meta?.type === 'remove') suggestions = suggestions.filter(s => !meta.ids.includes(s.id))
        if (suggestions === prev.suggestions) return prev
        return { suggestions, decorations: buildDecorations(state.doc, state.schema, suggestions) }
      }
    },
    props: {
      decorations: state => suggestionsKey.getState(state)?.decorations
    },
    view: () => ({
      update(view, prevState) {
        const next = getSuggestions(view.state)
        if (next !== getSuggestions(prevState)) onChange?.(next)
      }
    })
  })
}

/**
 * Turns the model's find/replace edits into suggestions over the current document.
 * `failed` lists edits whose text could not be found (or parsed).
 */
export function buildSuggestions(editor: Editor, edits: StageEdit[], group: string): { suggestions: Suggestion[], failed: number[] } {
  const { doc, schema } = editor.state
  const blocks: { node: PMNode, pos: number }[] = []
  doc.forEach((node, pos) => blocks.push({ node, pos }))
  const serialize = (node: PMNode) => editor.markdown?.serialize({ type: 'doc', content: [node.toJSON()] }).trim() ?? node.textContent
  const { hunks, failed } = locateEdits(blocks.map(b => serialize(b.node)), edits)
  const suggestions: Suggestion[] = []
  hunks.forEach((hunk, i) => {
    let nodes: PMNode[]
    try {
      const parsed = hunk.markdown.trim() ? editor.markdown?.parse(hunk.markdown).content ?? [] : []
      nodes = parsed.map(json => schema.nodeFromJSON(json))
    } catch {
      failed.push(...hunk.edits)
      return
    }
    let original = blocks.slice(hunk.start, hunk.end)
    let start = hunk.start
    // Shrink to the blocks that really change
    while (original.length && nodes.length && original[0]!.node.eq(nodes[0]!)) {
      original = original.slice(1)
      nodes = nodes.slice(1)
      start++
    }
    while (original.length && nodes.length && original.at(-1)!.node.eq(nodes.at(-1)!)) {
      original = original.slice(0, -1)
      nodes = nodes.slice(0, -1)
    }
    if (!original.length && !nodes.length) return
    const from = original[0]?.pos ?? blocks[start]?.pos ?? doc.content.size
    const to = original.length ? original.at(-1)!.pos + original.at(-1)!.node.nodeSize : from
    suggestions.push({ id: `${group}:${i}`, group, from, to, original: doc.slice(from, to).content, nodes })
  })
  failed.sort((a, b) => a - b)
  return { suggestions, failed }
}

export interface SuggestionsOptions {
  onChange?: (suggestions: Suggestion[]) => void
}

export const Suggestions = Extension.create<SuggestionsOptions>({
  name: 'stageSuggestions',
  addOptions: () => ({ onChange: undefined }),
  addProseMirrorPlugins() {
    return [suggestionsPlugin(suggestions => this.options.onChange?.(suggestions))]
  }
})
