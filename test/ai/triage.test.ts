import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildTriagePrompt, MAX_GAPS, normalizeTriage, runTriage, TriageFormatError } from '../../server/ai/triage'
import type { QueryFn } from '../../server/agents/types'
import { makeSource } from './helpers'

const gap = (patch: Record<string, unknown> = {}) => ({
  type: 'grilling', title: 'Card limits', question: 'What is the max amount?', why: 'Changes validation', blocking: false, recommendation: '1000 EUR', ...patch
})
const raw = (patch: Record<string, unknown> = {}) => ({
  verdict: 'ready', risk: 'normal', summary: 'Add Apple Pay.', reasons: ['Touches payments'], touchedAreas: [{ path: 'src/pay.ts', why: 'checkout' }], gaps: [], fog: [], ...patch
})

describe('normalizeTriage', () => {
  it('puts blocking gaps first and forces needs-info when one exists', () => {
    const out = normalizeTriage(raw({ gaps: [gap({ title: 'A' }), gap({ title: 'B', question: 'Who signs off?', blocking: true })] }))
    expect(out.gaps.map(g => g.title)).toEqual(['B', 'A'])
    expect(out.verdict).toBe('needs-info')
  })

  it('keeps needs-info from the model even without blocking gaps', () => {
    expect(normalizeTriage(raw({ verdict: 'needs-info', gaps: [gap()] })).verdict).toBe('needs-info')
  })

  it('drops duplicate and empty questions and caps the list', () => {
    const many = Array.from({ length: MAX_GAPS + 5 }, (_, i) => gap({ title: `T${i}`, question: `Q${i}?` }))
    const out = normalizeTriage(raw({ gaps: [gap(), gap({ question: '  what is the MAX amount? ' }), gap({ question: ' ' }), ...many] }))
    expect(out.gaps).toHaveLength(MAX_GAPS)
    expect(out.gaps.filter(g => /max amount/i.test(g.question))).toHaveLength(1)
  })

  it('trims text, drops empty fog and areas, and omits an empty recommendation', () => {
    const out = normalizeTriage(raw({ fog: [' later: refunds ', ''], touchedAreas: [{ path: ' ', why: 'x' }], gaps: [gap({ recommendation: ' ' })] }))
    expect(out.fog).toEqual(['later: refunds'])
    expect(out.touchedAreas).toEqual([])
    expect(out.gaps[0]).not.toHaveProperty('recommendation')
  })

  it('keeps 2–4 distinct options and a recommended index that points at one', () => {
    const opt = (label: string) => ({ label, consequence: `${label} means x` })
    const out = normalizeTriage(raw({
      gaps: [
        gap({ title: 'A', question: 'A?', options: [opt(' 1000 EUR '), opt('1000 eur'), opt('No limit'), opt(' '), opt('500'), opt('250'), opt('100')], recommendedOption: 2 }),
        gap({ title: 'B', question: 'B?', options: [opt('Only one')], recommendedOption: 0 }),
        gap({ title: 'C', question: 'C?', options: [opt('x'), opt('y')], recommendedOption: 5 })
      ]
    }))
    const [a, b, c] = out.gaps
    expect(a!.options!.map(o => o.label)).toEqual(['1000 EUR', 'No limit', '500', '250'])
    // Index 2 of the raw list ('No limit') survives the cleanup at its new index
    expect(a!.recommendedOption).toBe(1)
    expect(b).not.toHaveProperty('options')
    expect(b).not.toHaveProperty('recommendedOption')
    expect(c!.options).toHaveLength(2)
    expect(c).not.toHaveProperty('recommendedOption')
  })

  it('rejects an invalid shape or risk', () => {
    expect(() => normalizeTriage({ verdict: 'ready' })).toThrow(TriageFormatError)
    expect(() => normalizeTriage(raw({ risk: 'extreme' }))).toThrow(TriageFormatError)
  })
})

describe('buildTriagePrompt', () => {
  it('includes the intake, sources, existing tickets and the current fog', () => {
    const { prompt, systemAppend } = buildTriagePrompt({
      title: 'Apple Pay',
      briefMarkdown: '## Destination\n\nPay with Apple Pay',
      sources: [makeSource({ id: 'jira1', title: 'PAY-12', markdown: 'Ticket body' })],
      issues: [{ file: 'issues/01-limits.md', title: 'Limits', type: 'grilling', status: 'resolved' }]
    })
    expect(prompt).toContain('Pay with Apple Pay')
    expect(prompt).toContain('Ticket body')
    expect(prompt).toContain('issues/01-limits.md')
    expect(systemAppend).toMatch(/read-only/i)
    expect(systemAppend).toMatch(/AGENTS\.md/)
  })
})

describe('runTriage', () => {
  let repo: string
  beforeEach(async () => {
    repo = await realpath(await mkdtemp(join(tmpdir(), 'triage-repo-')))
    await mkdir(join(repo, 'src'))
    await writeFile(join(repo, 'src', 'pay.ts'), 'export {}')
  })
  afterEach(() => rm(repo, { recursive: true, force: true }))

  const msg = (m: Record<string, unknown>) => m as unknown as SDKMessage
  function fakeQuery(result: Record<string, unknown>, before: SDKMessage[] = []) {
    const calls: Array<{ prompt: string, options: Options }> = []
    const query: QueryFn = (params) => {
      calls.push({ prompt: params.prompt as string, options: params.options! })
      return (async function* () {
        yield msg({ type: 'system', subtype: 'init', model: 'm', tools: ['Read'], mcp_servers: [] })
        yield* before
        yield msg({ type: 'result', subtype: 'success', is_error: false, num_turns: 3, ...result })
      })()
    }
    return { query, calls }
  }
  const input = { title: 'Apple Pay', briefMarkdown: 'Pay', sources: [], issues: [] }

  it('runs a read-only agent in the repo with structured output and returns the parsed result', async () => {
    const { query, calls } = fakeQuery({ structured_output: raw({ gaps: [gap({ blocking: true })] }), result: '' })
    const events: string[] = []
    const out = await runTriage({ repoPath: repo, input, model: 'claude-x', query, signal: new AbortController().signal, onEvent: e => events.push(e.text) })
    expect(out.verdict).toBe('needs-info')
    const options = calls[0]!.options
    expect(options.cwd).toBe(repo)
    expect(options.settingSources).toEqual([])
    expect(options.strictMcpConfig).toBe(true)
    expect(options.mcpServers).toEqual({})
    expect(options.tools).toEqual(['Read', 'Grep', 'Glob'])
    expect(options.outputFormat?.type).toBe('json_schema')
    // The Claude Code CLI rejects the draft 2020-12 meta-schema zod emits by default
    expect(options.outputFormat?.schema).not.toHaveProperty('$schema')
    expect(options.outputFormat?.schema).toMatchObject({ type: 'object', required: expect.arrayContaining(['verdict', 'gaps']) })
    expect(options.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Write', 'Edit', 'WebFetch']))
    expect(events.some(t => /started/i.test(t))).toBe(true)
  })

  it('denies writes and reads outside the repo through its policy', async () => {
    const { query, calls } = fakeQuery({ structured_output: raw() })
    await runTriage({ repoPath: repo, input, model: 'm', query, signal: new AbortController().signal, onEvent: () => {} })
    const canUseTool = calls[0]!.options.canUseTool!
    const ctx = { signal: new AbortController().signal } as Parameters<typeof canUseTool>[2]
    expect((await canUseTool('Read', { file_path: join(repo, 'src', 'pay.ts') }, ctx)).behavior).toBe('allow')
    expect((await canUseTool('Read', { file_path: '/etc/passwd' }, ctx)).behavior).toBe('deny')
    expect((await canUseTool('Write', { file_path: join(repo, 'x.md'), content: 'x' }, ctx)).behavior).toBe('deny')
    expect((await canUseTool('Write', { file_path: join(repo, '.scratch', 'a', 'x.md'), content: 'x' }, ctx)).behavior).toBe('deny')
    // The SDK delivers the JSON assessment through this tool
    expect((await canUseTool('StructuredOutput', { verdict: 'ready' }, ctx)).behavior).toBe('allow')
    const bash = await canUseTool('Bash', { command: 'ls' }, ctx)
    expect(bash.behavior === 'deny' && bash.message).toMatch(/read-only/)
  })

  it('falls back to JSON in the result text', async () => {
    const { query } = fakeQuery({ result: `\`\`\`json\n${JSON.stringify(raw({ risk: 'low' }))}\n\`\`\`` })
    const out = await runTriage({ repoPath: repo, input, model: 'm', query, signal: new AbortController().signal, onEvent: () => {} })
    expect(out.risk).toBe('low')
  })

  it('fails on an agent error or an unparseable answer', async () => {
    const failed = fakeQuery({ subtype: 'error_max_turns', is_error: true, errors: ['too long'] })
    await expect(runTriage({ repoPath: repo, input, model: 'm', query: failed.query, signal: new AbortController().signal, onEvent: () => {} }))
      .rejects.toThrow(/error_max_turns/)
    const prose = fakeQuery({ result: 'I think it is fine.' })
    await expect(runTriage({ repoPath: repo, input, model: 'm', query: prose.query, signal: new AbortController().signal, onEvent: () => {} }))
      .rejects.toThrow(TriageFormatError)
  })
})
