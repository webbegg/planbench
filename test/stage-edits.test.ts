import { describe, expect, it } from 'vitest'
import { parseAssistantReply } from '../shared/utils/stage-edits'

describe('parseAssistantReply', () => {
  it('returns plain replies unchanged, with no edits', () => {
    expect(parseAssistantReply('Looks good.\n')).toEqual({ text: 'Looks good.', edits: [], pending: false })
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
      pending: false
    })
  })

  it('hides an unfinished trailing edit block while the reply is still streaming', () => {
    const out = parseAssistantReply('Here is the change.\n<edit>\n<find>\nfoo\n</fi')
    expect(out).toEqual({ text: 'Here is the change.', edits: [], pending: true })
  })

  it('keeps the inner whitespace of find/replace except the newline next to the tags', () => {
    const out = parseAssistantReply('<edit>\n<find>\n  indented\n\n</find>\n<replace>\n\n</replace>\n</edit>')
    expect(out.edits).toEqual([{ find: '  indented\n', replace: '' }])
  })

  it('ignores malformed blocks without a replace part', () => {
    expect(parseAssistantReply('x <edit><find>a</find></edit> y').edits).toEqual([])
  })
})
