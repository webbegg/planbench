import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Notebook, Source } from '../../shared/types/notebook'
import type { StageState } from '../../shared/types/stages'
import {
  intentDir,
  IntentError,
  renderNotebookFile,
  renderSourceFile,
  renderSourcesIndex,
  writeIntentContext
} from '../../server/intent/writer'

const ID_A = '11111111-1111-4111-8111-111111111111'
const ID_B = '22222222-2222-4222-8222-222222222222'
const ID_STALE = '33333333-3333-4333-8333-333333333333'

let repo: string
let outside: string

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'intent-repo-'))
  outside = await mkdtemp(join(tmpdir(), 'intent-outside-'))
})

afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

function notebook(over: Partial<Notebook> = {}): Notebook {
  return {
    id: 'nb-1',
    title: 'Checkout Apple Pay',
    slug: 'checkout-apple-pay',
    repoPath: repo,
    docMarkdown: 'We need Apple Pay. See [src:' + ID_A + '].',
    createdAt: '2026-11-13T00:00:00.000Z',
    updatedAt: '2026-11-13T00:00:00.000Z',
    ...over
  }
}

function source(over: Partial<Source> = {}): Source {
  return {
    id: ID_A,
    notebookId: 'nb-1',
    type: 'github',
    url: 'https://github.com/acme/shop/issues/1',
    title: 'Add Apple Pay',
    markdown: '# Add Apple Pay\n\nBody text.',
    meta: { state: 'open', number: 1, draft: false, labels: ['a'], nested: { x: 1 } },
    fetchedAt: '2026-11-13T10:00:00.000Z',
    ...over
  }
}

describe('intentDir', () => {
  it('returns <repo>/intent/<slug>', () => {
    expect(intentDir(repo, 'checkout-apple-pay')).toBe(join(repo, 'intent', 'checkout-apple-pay'))
  })

  it('rejects a relative repoPath', () => {
    expect(() => intentDir('relative/repo', 'ok')).toThrow(IntentError)
  })

  it.each(['../x', 'a/b', '.', '', '..', 'A', '-x', 'x-', 'a\\b', 'a b'])('rejects slug %j', (slug) => {
    expect(() => intentDir(repo, slug)).toThrow(IntentError)
  })

  it('refuses a symlinked intent dir', async () => {
    await symlink(outside, join(repo, 'intent'))
    expect(() => intentDir(repo, 'ok')).toThrow(IntentError)
  })

  it('refuses a symlinked slug, context or context/sources dir', async () => {
    await mkdir(join(repo, 'intent'))
    await symlink(outside, join(repo, 'intent', 'ok'))
    expect(() => intentDir(repo, 'ok')).toThrow(IntentError)

    await mkdir(join(repo, 'intent', 'two'))
    await symlink(outside, join(repo, 'intent', 'two', 'context'))
    expect(() => intentDir(repo, 'two')).toThrow(IntentError)

    await mkdir(join(repo, 'intent', 'three', 'context'), { recursive: true })
    await symlink(outside, join(repo, 'intent', 'three', 'context', 'sources'))
    expect(() => intentDir(repo, 'three')).toThrow(IntentError)
  })
})

describe('renderSourceFile', () => {
  it('writes frontmatter, body and AI summary', () => {
    const out = renderSourceFile(source({ summary: 'It adds Apple Pay. > "quote"' }))
    expect(out).toBe([
      '---',
      `id: "${ID_A}"`,
      'type: "github"',
      'title: "Add Apple Pay"',
      'url: "https://github.com/acme/shop/issues/1"',
      'fetched_at: "2026-11-13T10:00:00.000Z"',
      'state: "open"',
      'number: 1',
      'draft: false',
      '---',
      '',
      '# Add Apple Pay',
      '',
      'Body text.',
      '',
      '## AI summary',
      '',
      'It adds Apple Pay. > "quote"',
      ''
    ].join('\n'))
  })

  it('escapes quotes, colons and newlines in frontmatter strings', () => {
    const out = renderSourceFile(source({
      title: 'He said: "hi"\n---\nid: evil',
      meta: { 'note': 'a: b\nc', 'bad key': 'x', 'id': 'override' },
      summary: undefined
    }))
    const front = out.split('\n---\n')[0]!
    expect(front).toContain('title: "He said: \\"hi\\"\\n---\\nid: evil"')
    expect(front).toContain('note: "a: b\\nc"')
    expect(front).not.toContain('bad key')
    expect(front).not.toContain('override')
    expect(front.split('\n').filter(l => l.startsWith('id:'))).toEqual([`id: "${ID_A}"`])
    expect(out).not.toContain('## AI summary')
  })
})

describe('renderSourcesIndex', () => {
  it('renders a linked table and the citation convention', () => {
    const out = renderSourcesIndex([source(), source({ id: ID_B, type: 'note', url: undefined, title: 'A | B\nC' })])
    expect(out).toContain('| id | type | title | url | fetched_at |')
    expect(out).toContain(`| [src:${ID_A}](sources/${ID_A}.md) | github | Add Apple Pay | https://github.com/acme/shop/issues/1 | 2026-11-13T10:00:00.000Z |`)
    expect(out).toContain(`| [src:${ID_B}](sources/${ID_B}.md) | note | A \\| B C |  | 2026-11-13T10:00:00.000Z |`)
    expect(out).toMatch(/\[src:<id>\]/)
  })
})

describe('renderNotebookFile', () => {
  it('renders the title and raw notes, with a placeholder when empty', () => {
    expect(renderNotebookFile(notebook())).toBe(`# Checkout Apple Pay\n\nWe need Apple Pay. See [src:${ID_A}].\n`)
    expect(renderNotebookFile(notebook({ docMarkdown: '  ' }))).toMatch(/^# Checkout Apple Pay\n\n_.+_\n$/)
  })

  it('appends written planning stages with their status and fingerprint, skipping empty ones', () => {
    const fp = 'a'.repeat(64)
    const record = (key: StageState['key'], docMarkdown: string) => ({ key, docMarkdown, fingerprint: fp, updatedAt: '2026-11-25T00:00:00.000Z' })
    const stages: StageState[] = [
      { key: 'research', status: 'approved', locked: false, record: record('research', '# Research\n\nFacts\n\n```md\n# kept\n```') },
      { key: 'spec', status: 'draft', locked: false, record: record('spec', 'REQ-001') },
      { key: 'design', status: 'empty', locked: false },
      { key: 'plan', status: 'empty', locked: true, blockedBy: 'design' }
    ]
    const out = renderNotebookFile(notebook(), stages)
    expect(out.startsWith(`# Checkout Apple Pay\n\n## Brief\n\nWe need Apple Pay. See [src:${ID_A}].\n`)).toBe(true)
    expect(out).toContain(`## Stage: Research\n\nStatus: approved · fingerprint ${fp.slice(0, 12)}\n\n### Research\n\nFacts\n\n\`\`\`md\n# kept\n\`\`\`\n`)
    expect(out).toContain('## Stage: Specification\n\nStatus: draft (not approved)')
    expect(out).not.toContain('Technical design')
  })
})

describe('writeIntentContext', () => {
  it('writes the context layout', async () => {
    const res = await writeIntentContext({ repoPath: repo, notebook: notebook(), sources: [source(), source({ id: ID_B })] })
    const dir = join(repo, 'intent', 'checkout-apple-pay')
    expect(res.dir).toBe(dir)
    expect(res.removed).toEqual([])
    expect([...res.written].sort()).toEqual([
      'context/.generated',
      'context/notebook.md',
      'context/sources.md',
      `context/sources/${ID_A}.md`,
      `context/sources/${ID_B}.md`
    ])
    expect(await readFile(join(dir, 'context/notebook.md'), 'utf8')).toBe(renderNotebookFile(notebook()))
    expect(await readFile(join(dir, 'context/sources.md'), 'utf8')).toBe(renderSourcesIndex([source(), source({ id: ID_B })]))
    expect(await readFile(join(dir, `context/sources/${ID_A}.md`), 'utf8')).toBe(renderSourceFile(source()))
    const generated = await readFile(join(dir, 'context/.generated'), 'utf8')
    expect(generated).toContain('context/sources.md')
    expect(generated).toContain(`context/sources/${ID_B}.md`)
    expect((await readdir(join(dir, 'context/sources'))).sort()).toEqual([`${ID_A}.md`, `${ID_B}.md`])
  })

  it('removes only stale generated snapshots', async () => {
    const dir = join(repo, 'intent', 'checkout-apple-pay')
    await mkdir(join(dir, 'context/sources'), { recursive: true })
    await writeFile(join(dir, 'INTENT.md'), 'agent intent')
    await writeFile(join(dir, 'spec.md'), 'agent spec')
    await writeFile(join(dir, 'context/codebase.md'), 'agent codebase')
    await writeFile(join(dir, 'context/sources/notes.md'), 'user notes')
    await writeFile(join(dir, `context/sources/${ID_STALE}.md`), 'stale')

    const res = await writeIntentContext({ repoPath: repo, notebook: notebook(), sources: [source()] })
    expect(res.removed).toEqual([`context/sources/${ID_STALE}.md`])
    expect((await readdir(join(dir, 'context/sources'))).sort()).toEqual([`${ID_A}.md`, 'notes.md'])
    expect(await readFile(join(dir, 'INTENT.md'), 'utf8')).toBe('agent intent')
    expect(await readFile(join(dir, 'spec.md'), 'utf8')).toBe('agent spec')
    expect(await readFile(join(dir, 'context/codebase.md'), 'utf8')).toBe('agent codebase')
    expect(await readFile(join(dir, 'context/sources/notes.md'), 'utf8')).toBe('user notes')
  })

  it('is idempotent', async () => {
    const input = { repoPath: repo, notebook: notebook(), sources: [source()] }
    const first = await writeIntentContext(input)
    const dir = first.dir
    const before = await readFile(join(dir, `context/sources/${ID_A}.md`), 'utf8')
    const second = await writeIntentContext(input)
    expect(second.written).toEqual(first.written)
    expect(second.removed).toEqual([])
    expect(await readFile(join(dir, `context/sources/${ID_A}.md`), 'utf8')).toBe(before)
    expect((await readdir(join(dir, 'context'))).sort()).toEqual(['.generated', 'notebook.md', 'sources', 'sources.md'])
  })

  it('rejects non-UUID source ids without writing anything', async () => {
    await expect(writeIntentContext({ repoPath: repo, notebook: notebook(), sources: [source({ id: '../../evil' })] }))
      .rejects.toThrow(IntentError)
    await expect(lstat(join(repo, 'intent'))).rejects.toThrow()
  })

  it('rejects a relative repoPath and a bad notebook slug', async () => {
    await expect(writeIntentContext({ repoPath: 'rel', notebook: notebook(), sources: [] })).rejects.toThrow(IntentError)
    await expect(writeIntentContext({ repoPath: repo, notebook: notebook({ slug: '../x' }), sources: [] })).rejects.toThrow(IntentError)
  })

  it('refuses a repoPath that does not exist instead of creating it', async () => {
    const missing = join(outside, 'nope')
    await expect(writeIntentContext({ repoPath: missing, notebook: notebook(), sources: [] })).rejects.toThrow(IntentError)
    await expect(lstat(missing)).rejects.toThrow()
  })

  it('does not follow a symlinked intent dir outside the repo', async () => {
    await symlink(outside, join(repo, 'intent'))
    await expect(writeIntentContext({ repoPath: repo, notebook: notebook(), sources: [source()] })).rejects.toThrow(IntentError)
    expect(await readdir(outside)).toEqual([])
  })

  it('replaces a planted tmp symlink instead of writing through it', async () => {
    const dir = join(repo, 'intent', 'checkout-apple-pay')
    await mkdir(join(dir, 'context/sources'), { recursive: true })
    const target = join(outside, 'victim.txt')
    await writeFile(target, 'untouched')
    await symlink(target, join(dir, 'context/sources.md.tmp'))
    await writeIntentContext({ repoPath: repo, notebook: notebook(), sources: [source()] })
    expect(await readFile(target, 'utf8')).toBe('untouched')
  })
})
