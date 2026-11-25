import { Fragment, Schema } from '@tiptap/pm/model'
import type { Node as PMNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'
import { acceptTr, getSuggestions, rejectTr, setSuggestionsTr, suggestionsPlugin } from '../app/components/editor/suggestions/SuggestionsExtension'
import type { Suggestion } from '../app/components/editor/suggestions/SuggestionsExtension'
import { diffFragments } from '../app/components/editor/suggestions/diff'
import { locateEdits, wordDiff } from '../app/components/editor/suggestions/locate'

describe('locateEdits', () => {
  const blocks = ['# Spec', 'Intro text here.', '- **REQ-001:** one\n- **REQ-002:** two', '## Notes']

  it('maps an edit to the smallest block range and rewrites only that range', () => {
    const { hunks, failed } = locateEdits(blocks, [{ find: '**REQ-002:** two', replace: '**REQ-002:** two, revised' }])
    expect(failed).toEqual([])
    expect(hunks).toEqual([{ start: 2, end: 3, markdown: '- **REQ-001:** one\n- **REQ-002:** two, revised', edits: [0] }])
  })

  it('spans several blocks when the find text crosses a block boundary', () => {
    const { hunks } = locateEdits(blocks, [{ find: 'here.\n\n- **REQ-001:**', replace: 'here.\n\n- **REQ-000:** zero\n- **REQ-001:**' }])
    expect(hunks).toEqual([{ start: 1, end: 3, markdown: 'Intro text here.\n\n- **REQ-000:** zero\n- **REQ-001:** one\n- **REQ-002:** two', edits: [0] }])
  })

  it('appends empty-find edits at the end, merged into one hunk', () => {
    const { hunks } = locateEdits(blocks, [{ find: '', replace: 'A' }, { find: '', replace: 'B' }])
    expect(hunks).toEqual([{ start: 4, end: 4, markdown: 'A\n\nB', edits: [0, 1] }])
  })

  it('tolerates whitespace differences, and reports edits it cannot place', () => {
    const { hunks, failed } = locateEdits(blocks, [
      { find: 'Intro   text\nhere.', replace: 'Intro.' },
      { find: 'not in the document', replace: 'x' }
    ])
    expect(hunks).toEqual([{ start: 1, end: 2, markdown: 'Intro.', edits: [0] }])
    expect(failed).toEqual([1])
  })

  it('merges edits that touch the same blocks and keeps hunks in document order', () => {
    const { hunks } = locateEdits(blocks, [
      { find: '## Notes', replace: '## Open notes' },
      { find: '**REQ-001:** one', replace: '**REQ-001:** uno' },
      { find: '**REQ-002:** two', replace: '**REQ-002:** dos' }
    ])
    expect(hunks).toEqual([
      { start: 2, end: 3, markdown: '- **REQ-001:** uno\n- **REQ-002:** dos', edits: [1, 2] },
      { start: 3, end: 4, markdown: '## Open notes', edits: [0] }
    ])
  })
})

describe('wordDiff', () => {
  it('returns equal, deleted and inserted runs that rebuild both texts', () => {
    const ops = wordDiff('The system records the order.', 'The system MUST record the order.')
    expect(ops.filter(o => o.type !== 'ins').map(o => o.text).join('')).toBe('The system records the order.')
    expect(ops.filter(o => o.type !== 'del').map(o => o.text).join('')).toBe('The system MUST record the order.')
    expect(ops.filter(o => o.type === 'del').map(o => o.text.trim())).toEqual(['records'])
    expect(ops.filter(o => o.type === 'ins').map(o => o.text.trim()).join(' ')).toBe('MUST record')
  })
})

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*', attrs: { level: { default: 1 } } },
    bulletList: { group: 'block', content: 'listItem+' },
    listItem: { content: 'paragraph block*' },
    text: { group: 'inline' }
  }
})
const p = (text: string) => schema.node('paragraph', null, text ? [schema.text(text)] : [])
const h = (text: string, level = 1) => schema.node('heading', { level }, [schema.text(text)])
const ul = (...items: string[]) => schema.node('bulletList', null, items.map(t => schema.node('listItem', null, [p(t)])))
const frag = (...nodes: PMNode[]) => Fragment.from(nodes)

describe('diffFragments', () => {
  it('diffs a changed paragraph word by word at real document positions', () => {
    // A paragraph at position 10: its text starts at 11
    const specs = diffFragments(frag(p('pay by card')), frag(p('pay by Apple Pay')), 10)
    expect(specs).toEqual([
      { kind: 'del-text', from: 18, to: 22 },
      { kind: 'ins-text', pos: 22, text: 'Apple Pay' }
    ])
  })

  it('descends into lists: only the changed item is marked, an added item is inserted after it', () => {
    const oldList = ul('one', 'two')
    const specs = diffFragments(frag(oldList), frag(ul('one', 'two!', 'three')), 0)
    // list(0) > item(1) > p(2) "one" ... item 2 starts at 1 + 7 = 8, its paragraph at 9, text at 10
    expect(specs).toEqual([
      { kind: 'del-text', from: 10, to: 13 },
      { kind: 'ins-text', pos: 13, text: 'two!' },
      { kind: 'ins-nodes', pos: 15, nodes: [expect.objectContaining({ type: schema.nodes.listItem })] }
    ])
  })

  it('marks removed blocks and inserts new ones when types differ', () => {
    const specs = diffFragments(frag(h('Title'), p('gone')), frag(h('Title'), h('Now a heading', 2)), 0)
    expect(specs).toEqual([
      { kind: 'del-node', from: 7, to: 13 },
      { kind: 'ins-nodes', pos: 13, nodes: [expect.objectContaining({ type: schema.nodes.heading })] }
    ])
  })

  it('flags a block whose text is unchanged but whose formatting or attributes changed', () => {
    expect(diffFragments(frag(h('Same', 1)), frag(h('Same', 2)), 0)).toEqual([{ kind: 'changed-node', from: 0, to: 6 }])
  })
})

describe('suggestions plugin', () => {
  // doc: h('Title') [0,7) p('alpha') [7,14) p('beta') [14,20)
  const start = () => EditorState.create({ doc: schema.node('doc', null, [h('Title'), p('alpha'), p('beta')]), plugins: [suggestionsPlugin()] })
  const onBeta = (state: EditorState): Suggestion => ({
    id: 'm1:0', group: 'm1', from: 14, to: 20, original: state.doc.slice(14, 20).content, nodes: [p('beta, revised')]
  })
  const text = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size, '|')

  it('keeps pending text out of the document until accepted', () => {
    let state = start()
    state = state.apply(setSuggestionsTr(state, [onBeta(state)]))
    expect(text(state)).toBe('Title|alpha|beta')
    expect(getSuggestions(state)).toHaveLength(1)
    state = state.apply(acceptTr(state, ['m1:0'])!)
    expect(text(state)).toBe('Title|alpha|beta, revised')
    expect(getSuggestions(state)).toEqual([])
  })

  it('rejecting drops the suggestion without touching the document', () => {
    let state = start()
    state = state.apply(setSuggestionsTr(state, [onBeta(state)]))
    state = state.apply(rejectTr(state, ['m1:0']))
    expect(text(state)).toBe('Title|alpha|beta')
    expect(getSuggestions(state)).toEqual([])
  })

  it('follows edits elsewhere, and drops a suggestion whose blocks the user edits', () => {
    let state = start()
    state = state.apply(setSuggestionsTr(state, [onBeta(state)]))
    state = state.apply(state.tr.insertText('!!', 8))
    expect(getSuggestions(state)[0]).toMatchObject({ from: 16, to: 22 })
    state = state.apply(acceptTr(state, ['m1:0'])!)
    expect(text(state)).toBe('Title|!!alpha|beta, revised')

    let other = start()
    other = other.apply(setSuggestionsTr(other, [onBeta(other)]))
    other = other.apply(other.tr.insertText('x', 16))
    expect(getSuggestions(other)).toEqual([])
  })

  it('accepts several suggestions in one step, later positions first', () => {
    let state = start()
    const onTitle: Suggestion = { id: 'm1:1', group: 'm1', from: 0, to: 7, original: state.doc.slice(0, 7).content, nodes: [] }
    state = state.apply(setSuggestionsTr(state, [onTitle, onBeta(state)]))
    state = state.apply(acceptTr(state, ['m1:0', 'm1:1'])!)
    expect(text(state)).toBe('alpha|beta, revised')
  })
})
