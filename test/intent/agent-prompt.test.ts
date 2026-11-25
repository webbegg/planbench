import { describe, expect, it } from 'vitest'
import type { Notebook, Source } from '../../shared/types/notebook'
import { buildIntentPrompt } from '../../server/intent/agent-prompt'

const notebook: Notebook = {
  id: 'nb-1',
  title: 'Checkout Apple Pay',
  slug: 'checkout-apple-pay',
  repoPath: '/repo',
  docMarkdown: 'notes',
  createdAt: '2026-11-13T00:00:00.000Z',
  updatedAt: '2026-11-13T00:00:00.000Z'
}

const sources: Source[] = [{
  id: '11111111-1111-4111-8111-111111111111',
  notebookId: 'nb-1',
  type: 'github',
  url: 'https://github.com/acme/shop/issues/1',
  title: 'Add Apple Pay',
  markdown: 'body',
  meta: {},
  fetchedAt: '2026-11-13T10:00:00.000Z'
}]

const dir = 'intent/checkout-apple-pay'

describe('buildIntentPrompt', () => {
  const { systemAppend, prompt } = buildIntentPrompt({ notebook, sources, intentRelDir: dir })
  const all = `${systemAppend}\n${prompt}`

  it('frames the agent as preparing an intent pack, not implementing', () => {
    expect(systemAppend).toMatch(/senior engineer/i)
    expect(systemAppend).toMatch(/do not implement/i)
  })

  it('asks to read the notebook and the sources index first, then sources just in time', () => {
    expect(prompt).toContain(`${dir}/context/notebook.md`)
    expect(prompt).toContain(`${dir}/context/sources.md`)
    expect(prompt.indexOf('context/notebook.md')).toBeLessThan(prompt.indexOf(`${dir}/context/sources/<id>.md`))
  })

  it('names every file of the pack with its structure', () => {
    for (const file of ['INTENT.md', 'spec.md', 'decisions.md', 'open-questions.md', 'context/codebase.md', 'plan.md']) {
      expect(prompt).toContain(`${dir}/${file}`)
    }
    expect(prompt).toMatch(/Given .* When .* Then/)
    expect(prompt).toContain('FR-001')
    expect(prompt).toContain('SC-001')
    expect(prompt).toMatch(/rejected alternatives/i)
  })

  it('asks for progress.md in artifactos-progress v1 and tells harnesses to keep it updated', () => {
    expect(prompt).toContain(`${dir}/progress.md`)
    expect(prompt).toContain('<!-- artifactos-progress v1 -->')
    expect(prompt).toContain('| id | task | status | spec | evidence |')
    expect(prompt).toMatch(/T1\.\.Tn/)
    expect(prompt).toMatch(/pending \| in_progress \| done \| blocked \| dropped/)
    expect(prompt).toContain('How to track progress')
    expect(prompt).toMatch(/append.*## Log/i)
  })

  it('requires citations and clarification markers', () => {
    expect(all).toContain('[src:<id>]')
    expect(all).toContain('[NEEDS CLARIFICATION:')
  })

  it('grounds codebase.md with Read/Glob/Grep exploration', () => {
    expect(prompt).toMatch(/Read.*Glob.*Grep/)
  })

  it('sets the write boundary and protects the generated context', () => {
    expect(systemAppend).toContain(`${dir}/`)
    expect(systemAppend).toContain(`${dir}/context/notebook.md`)
    expect(systemAppend).toContain(`${dir}/context/sources.md`)
    expect(systemAppend).toContain(`${dir}/context/sources/`)
  })

  it('lists the notebook title and source ids', () => {
    expect(prompt).toContain('Checkout Apple Pay')
    expect(prompt).toContain('[src:11111111-1111-4111-8111-111111111111]')
    expect(prompt).toContain('Add Apple Pay')
  })

  it('mentions GitHub MCP tools only when configured', () => {
    expect(all).not.toContain('mcp__github__')
    const withMcp = buildIntentPrompt({ notebook, sources, intentRelDir: dir, githubMcp: true })
    expect(withMcp.systemAppend).toContain('mcp__github__')
    expect(withMcp.systemAppend).toMatch(/read-only/i)
  })
})
