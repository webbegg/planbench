import { describe, expect, it } from 'vitest'
import { parseChatMarkdown, parseInline } from '../shared/utils/chat-markdown'

describe('parseInline', () => {
  it('reads code, bold, italic and links, and keeps the rest as text', () => {
    expect(parseInline('Use `pnpm test` and **never** _skip_ it, see [docs](https://x.dev/a).')).toEqual([
      { type: 'text', text: 'Use ' },
      { type: 'code', text: 'pnpm test' },
      { type: 'text', text: ' and ' },
      { type: 'strong', children: [{ type: 'text', text: 'never' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'skip' }] },
      { type: 'text', text: ' it, see ' },
      { type: 'link', href: 'https://x.dev/a', children: [{ type: 'text', text: 'docs' }] },
      { type: 'text', text: '.' }
    ])
  })

  it('never makes a link out of a non-http URL, and leaves markers inside code alone', () => {
    expect(parseInline('[x](javascript:alert(1))')).toEqual([{ type: 'text', text: '[x](javascript:alert(1))' }])
    expect(parseInline('`**a**`')).toEqual([{ type: 'code', text: '**a**' }])
    expect(parseInline('a_b_c and 2 * 3 * 4')).toEqual([{ type: 'text', text: 'a_b_c and 2 * 3 * 4' }])
  })

  it('leaves underscores inside words alone and stays fast on unclosed markers', () => {
    expect(parseInline('my__init__file')).toEqual([{ type: 'text', text: 'my__init__file' }])
    // Capped spans keep this linear: about 90 ms on a laptop for 40,000 unclosed markers. An
    // uncapped span pattern is quadratic and takes seconds here, so the budget is wide enough for
    // a slow CI runner and still far below the regression it guards against
    const started = performance.now()
    parseChatMarkdown('**a '.repeat(40000))
    expect(performance.now() - started).toBeLessThan(2000)
  })

  it('keeps raw HTML as text', () => {
    expect(parseInline('<img src=x onerror=alert(1)>')).toEqual([{ type: 'text', text: '<img src=x onerror=alert(1)>' }])
  })
})

describe('parseChatMarkdown', () => {
  it('splits paragraphs, headings, lists, code blocks, quotes and rules', () => {
    const blocks = parseChatMarkdown([
      '## Plan',
      'First line',
      'same paragraph.',
      '',
      '- one',
      '- **two**',
      '',
      '1. a',
      '2) b',
      '',
      '```ts',
      'const a = 1',
      '',
      'const b = 2',
      '```',
      '> quoted',
      '---',
      'end'
    ].join('\n'))
    expect(blocks.map(b => b.type)).toEqual(['heading', 'paragraph', 'list', 'list', 'code', 'quote', 'rule', 'paragraph'])
    expect(blocks[0]).toEqual({ type: 'heading', level: 2, children: [{ type: 'text', text: 'Plan' }] })
    expect(blocks[1]).toEqual({ type: 'paragraph', children: [{ type: 'text', text: 'First line\nsame paragraph.' }] })
    expect(blocks[2]).toMatchObject({ type: 'list', ordered: false, items: [[{ type: 'text', text: 'one' }], [{ type: 'strong' }]] })
    expect(blocks[3]).toMatchObject({ type: 'list', ordered: true, start: 1 })
    expect(blocks[4]).toEqual({ type: 'code', lang: 'ts', text: 'const a = 1\n\nconst b = 2' })
    expect(blocks[5]).toEqual({ type: 'quote', children: [{ type: 'text', text: 'quoted' }] })
  })

  it('closes an unfinished code block at the end (a reply still streaming)', () => {
    expect(parseChatMarkdown('```\nhalf')).toEqual([{ type: 'code', lang: '', text: 'half' }])
  })

  it('returns nothing for blank text', () => {
    expect(parseChatMarkdown('  \n\n')).toEqual([])
  })
})
