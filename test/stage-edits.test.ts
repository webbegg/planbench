import { describe, expect, it } from 'vitest'
import { parseAssistantReply } from '../shared/utils/stage-edits'

describe('parseAssistantReply', () => {
  it('returns plain replies unchanged, with no edits', () => {
    expect(parseAssistantReply('Looks good.\n')).toEqual({ text: 'Looks good.', edits: [], answers: [], pending: false })
  })

  it('extracts edit blocks in order and removes them from the text', () => {
    const reply = [
      'I tightened REQ-001 and added a criterion.',
      '<edit>',
      '<find>',
      '- **REQ-001:**',
      '</find>',
      '<replace>',
      '- **REQ-001:** When a buyer pays, the system MUST record the order.',
      '</replace>',
      '</edit>',
      'And one more:',
      '<edit><find></find><replace>## Notes\n\nNew section</replace></edit>'
    ].join('\n')
    expect(parseAssistantReply(reply)).toEqual({
      text: 'I tightened REQ-001 and added a criterion.\n\nAnd one more:',
      edits: [
        { find: '- **REQ-001:**', replace: '- **REQ-001:** When a buyer pays, the system MUST record the order.' },
        { find: '', replace: '## Notes\n\nNew section' }
      ],
      answers: [],
      pending: false
    })
  })

  it('hides an unfinished trailing edit block while the reply is still streaming', () => {
    const out = parseAssistantReply('Here is the change.\n<edit>\n<find>\nfoo\n</fi')
    expect(out).toEqual({ text: 'Here is the change.', edits: [], answers: [], pending: true })
  })

  it('keeps the inner whitespace of find/replace except the newline next to the tags', () => {
    const out = parseAssistantReply('<edit>\n<find>\n  indented\n\n</find>\n<replace>\n\n</replace>\n</edit>')
    expect(out.edits).toEqual([{ find: '  indented\n', replace: '' }])
  })

  it('ignores malformed blocks without a replace part', () => {
    expect(parseAssistantReply('x <edit><find>a</find></edit> y').edits).toEqual([])
  })

  it('extracts recorded answers to tickets and removes them from the text', () => {
    const reply = 'Noted.\n<answer issue="issues/01-limits.md">\nUp to 1000 EUR per order.\n</answer>\nNext: who owns refunds?'
    expect(parseAssistantReply(reply)).toEqual({
      text: 'Noted.\n\nNext: who owns refunds?',
      edits: [],
      answers: [{ issue: 'issues/01-limits.md', answer: 'Up to 1000 EUR per order.' }],
      pending: false
    })
  })

  it('hides an unfinished answer block while streaming and drops answers without a ticket file', () => {
    expect(parseAssistantReply('Noted.\n<answer issue="issues/01-a.md">Up to')).toMatchObject({ text: 'Noted.', answers: [], pending: true })
    expect(parseAssistantReply('<answer issue="../map.md">x</answer><answer>y</answer>').answers).toEqual([])
  })
})
