import { describe, expect, it } from 'vitest'
import {
  keepCommentLines,
  docBody,
  docTitle,
  featureDir,
  getField,
  getSection,
  isFeatureSlug,
  parseScratchDoc,
  parseSourceFile,
  serializeScratchDoc,
  serializeSourceFile,
  setDocBody,
  setField,
  setSection
} from '../../server/scratch/format'

const issue = `# How flockr detects branch changes

Type: grilling
Status: needs-info
Assignee: Marcos Juan
Blocked by:
Map: [map](../map.md)

## Question

Which folder do we use?

Note: this line looks like a field but is body.

## Comments

- earlier comment
`

describe('scratch docs', () => {
  it('round-trips byte for byte', () => {
    for (const text of [issue, 'no title\n\nTODO: body\n', '# Only a title\n', '', '# T\nLabel: x\nbody right after\n']) {
      expect(serializeScratchDoc(parseScratchDoc(text))).toBe(text)
    }
  })

  it('reads the title, header fields and body', () => {
    const doc = parseScratchDoc(issue)
    expect(docTitle(doc)).toBe('How flockr detects branch changes')
    expect(docTitle(parseScratchDoc('# Map: herdr look\n\nLabel: wayfinder:map\n'))).toBe('herdr look')
    expect(getField(doc, 'status')).toBe('needs-info')
    expect(getField(doc, 'Blocked by')).toBe('')
    expect(getField(doc, 'Note')).toBeUndefined()
    expect(docBody(doc).startsWith('## Question')).toBe(true)
  })

  it('treats lines as fields only right after the title', () => {
    expect(getField(parseScratchDoc('TODO: x\n'), 'TODO')).toBeUndefined()
  })

  it('sets a field in place and appends a new one after the others', () => {
    let doc = setField(parseScratchDoc(issue), 'Status', 'resolved')
    doc = setField(doc, 'Priority', 'high')
    const text = serializeScratchDoc(doc)
    expect(text).toContain('Assignee: Marcos Juan\nBlocked by:\nMap: [map](../map.md)\nPriority: high\n\n## Question')
    expect(text).toContain('Status: resolved\n')
    expect(text).not.toContain('needs-info')
    expect(text.endsWith('- earlier comment\n')).toBe(true)
  })

  it('adds a header block to a doc without fields', () => {
    const text = serializeScratchDoc(setField(parseScratchDoc('# Spec: x\n\n## Problem\n\np\n'), 'Label', 'ready-for-agent'))
    expect(text).toBe('# Spec: x\n\nLabel: ready-for-agent\n\n## Problem\n\np\n')
  })

  it('replaces the body and keeps the header untouched', () => {
    const text = serializeScratchDoc(setDocBody(parseScratchDoc(issue), '## Question\n\nNew?'))
    expect(text).toBe(issue.slice(0, issue.indexOf('## Question')) + '## Question\n\nNew?\n')
    expect(serializeScratchDoc(setDocBody(parseScratchDoc(''), 'hello'))).toBe('hello\n')
  })
})

describe('sections', () => {
  const body = '## Destination\n\nShip it.\n\n## Notes\n\n```md\n## Not a heading\n```\n\n## Decisions so far\n\n<!-- one line -->\n\n## Out of scope\n\n- later\n'

  it('reads a section, ignoring headings inside code fences', () => {
    expect(getSection(body, 'notes')).toBe('```md\n## Not a heading\n```')
    expect(getSection(body, 'Not a heading')).toBeUndefined()
  })

  it('replaces one section and leaves the others byte for byte', () => {
    const next = setSection(body, 'Decisions so far', '- [A](issues/01-a.md): yes')
    expect(next).toBe(body.replace('<!-- one line -->', '- [A](issues/01-a.md): yes'))
  })

  it('appends a missing section at the end', () => {
    expect(setSection('## Notes\n\nx\n', 'Not yet specified', '- fog')).toBe('## Notes\n\nx\n\n## Not yet specified\n\n- fog\n')
    expect(setSection('', 'Notes', 'x')).toBe('## Notes\n\nx\n')
  })
})

describe('source files', () => {
  const source = {
    id: 's1',
    notebookId: 'nb',
    type: 'jira' as const,
    url: 'https://acme.atlassian.net/browse/PAY-1',
    title: 'PAY-1 Apple Pay',
    markdown: '## Description\n\nPay with Apple Pay.\n\n## Content\n\nnested heading',
    meta: { status: 'To Do', labels: ['web'] },
    summary: 'Wants Apple Pay.',
    fetchedAt: '2026-11-25T10:00:00.000Z'
  }

  it('round-trips a source, content last even when it has its own Content heading', () => {
    const text = serializeSourceFile(source)
    expect(text.startsWith('# PAY-1 Apple Pay\n\nType: jira\nURL: https://acme.atlassian.net/browse/PAY-1\n')).toBe(true)
    expect(parseSourceFile(text, 's1', 'nb')).toEqual(source)
  })

  it('omits empty optional parts', () => {
    const { url: _u, summary: _s, ...note } = source
    const back = parseSourceFile(serializeSourceFile({ ...note, type: 'note', meta: {} }), 's1', 'nb')
    expect(back).toEqual({ ...note, type: 'note', meta: {} })
  })

  it('rejects an unknown type', () => {
    expect(() => parseSourceFile('# x\n\nType: ftp\n\n## Content\n\nx', 's', 'n')).toThrow(/type/)
  })
})

describe('feature paths', () => {
  it('accepts kebab slugs and rejects traversal', () => {
    expect(isFeatureSlug('ui-herdr-look')).toBe(true)
    expect(isFeatureSlug('v2.1_plan')).toBe(true)
    for (const bad of ['', '..', '.hidden', 'a/b', 'a\\b', 'A B', 'x'.repeat(81)]) expect(isFeatureSlug(bad)).toBe(false)
  })

  it('resolves under <repo>/.scratch', () => {
    expect(featureDir('/repo', 'pay')).toBe('/repo/.scratch/pay')
    expect(() => featureDir('relative', 'pay')).toThrow()
    expect(() => featureDir('/repo', '../etc')).toThrow()
  })
})

describe('keepCommentLines (the editor drops <!-- --> lines)', () => {
  const before = [
    '<!-- top note -->', '',
    '## Destination', '', 'Ship.', '',
    '## Decisions so far', '', '<!-- one line per resolved ticket -->', '', '- [A](issues/01-a.md): yes', '',
    '## Gone', '', '<!-- under a removed heading -->', ''
  ].join('\n')

  it('puts each dropped comment back under its heading, and drops comments of removed sections', () => {
    const edited = '## Destination\n\nShip it now.\n\n## Decisions so far\n\n- [A](issues/01-a.md): yes\n'
    expect(keepCommentLines(before, edited)).toBe([
      '<!-- top note -->', '',
      '## Destination', '', 'Ship it now.', '',
      '## Decisions so far', '', '<!-- one line per resolved ticket -->', '', '- [A](issues/01-a.md): yes', ''
    ].join('\n'))
  })

  it('leaves text that still has its comments, or never had any, unchanged', () => {
    expect(keepCommentLines(before, before)).toBe(before)
    expect(keepCommentLines('## A\n\nx\n', '## A\n\ny\n')).toBe('## A\n\ny\n')
  })

  it('never treats text after a comment as part of it, and stays stable over repeated saves (verify B2)', () => {
    let disk = '## A\n\n<!-- todo --> see below\n\nPara one\n\n## B\n\nPara two\n\n<!-- guide -->\n'
    const fromEditor = (text: string) => text.split('\n').filter(l => !l.trim().startsWith('<!--')).join('\n')
    const first = keepCommentLines(disk, fromEditor(disk))
    for (let i = 0; i < 4; i++) disk = keepCommentLines(disk, fromEditor(disk))
    expect(disk).toBe(first)
    expect(disk.match(/Para one/g)).toHaveLength(1)
    expect(disk).toContain('## B\n\n<!-- guide -->\n')
  })

  it('ignores comment-looking lines inside code blocks', () => {
    const before = '## Design\n\n```html\n<!-- old example -->\n<div></div>\n```\n'
    expect(keepCommentLines(before, '## Design\n\n```html\n<div></div>\n```\n')).toBe('## Design\n\n```html\n<div></div>\n```\n')
  })

  it('keeps multi-line comments whole', () => {
    expect(keepCommentLines('## A\n\n<!--\nguide\n-->\n\nx\n', '## A\n\ny\n')).toBe('## A\n\n<!--\nguide\n-->\n\ny\n')
  })
})
