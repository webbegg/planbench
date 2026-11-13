import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Notebook, Source } from '../../shared/types/notebook'
import { runIntentBuild, type IntentEvent, type QueryFn } from '../../server/intent/build'

const SRC = '11111111-1111-4111-8111-111111111111'
let repo: string

beforeEach(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), 'build-repo-')))
})

afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
})

const notebook = (): Notebook => ({
  id: 'nb-1',
  title: 'Checkout Apple Pay',
  slug: 'checkout-apple-pay',
  repoPath: repo,
  docMarkdown: 'Need Apple Pay',
  createdAt: '2026-11-13T00:00:00.000Z',
  updatedAt: '2026-11-13T00:00:00.000Z'
})

const sources = (): Source[] => [{
  id: SRC,
  notebookId: 'nb-1',
  type: 'note',
  title: 'Note',
  markdown: 'body',
  meta: {},
  fetchedAt: '2026-11-13T10:00:00.000Z'
}]

const msg = (m: Record<string, unknown>) => m as unknown as SDKMessage

const init = msg({ type: 'system', subtype: 'init', model: 'claude-opus-5-5', tools: ['Read', 'Write'], mcp_servers: [], cwd: '/x' })
const success = msg({ type: 'result', subtype: 'success', is_error: false, num_turns: 7, total_cost_usd: 0.4321, result: 'Done.' })

interface FakeOptions {
  writeIntent?: boolean
  messages?: SDKMessage[]
}

function fakeQuery({ writeIntent = true, messages }: FakeOptions = {}) {
  const calls: Array<{ prompt: string, options?: Options, contextExisted: boolean, abortedAfterInit?: boolean }> = []
  const query: QueryFn = (params) => {
    const dir = join(repo, 'intent', 'checkout-apple-pay')
    calls.push({
      prompt: params.prompt as string,
      options: params.options,
      contextExisted: existsSync(join(dir, 'context', 'notebook.md')) && existsSync(join(dir, 'context', 'sources', `${SRC}.md`))
    })
    const call = calls.at(-1)!
    return (async function* () {
      yield init
      call.abortedAfterInit = params.options?.abortController?.signal.aborted
      yield msg({
        type: 'assistant',
        message: { content: [
          { type: 'text', text: 'x'.repeat(800) },
          { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: join(dir, 'INTENT.md'), content: '# I' } }
        ] }
      })
      if (writeIntent) {
        await writeFile(join(dir, 'INTENT.md'), '# Intent\n')
        await mkdir(join(dir, 'context'), { recursive: true })
        await writeFile(join(dir, 'context', 'codebase.md'), '# Codebase\n')
      }
      for (const m of messages ?? [success]) yield m
    })()
  }
  return { query, calls }
}

async function run(fake: ReturnType<typeof fakeQuery>, over: { githubToken?: string, claudeCodePath?: string, signal?: AbortSignal, onEvent?: (e: IntentEvent) => void } = {}) {
  const events: IntentEvent[] = []
  const out = await runIntentBuild({
    repoPath: repo,
    notebook: notebook(),
    sources: sources(),
    model: 'claude-opus-5-5',
    query: fake.query,
    onEvent: (e) => {
      events.push(e)
      over.onEvent?.(e)
    },
    signal: over.signal ?? new AbortController().signal,
    githubToken: over.githubToken,
    claudeCodePath: over.claudeCodePath
  })
  return { ...out, events }
}

describe('runIntentBuild', () => {
  it('writes the deterministic context before starting the agent', async () => {
    const fake = fakeQuery()
    await run(fake)
    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]!.contextExisted).toBe(true)
    expect(fake.calls[0]!.prompt).toContain('intent/checkout-apple-pay/context/notebook.md')
  })

  it('passes a locked-down agent configuration', async () => {
    const fake = fakeQuery()
    await run(fake)
    const o = fake.calls[0]!.options!
    expect(o.cwd).toBe(repo)
    expect(o.model).toBe('claude-opus-5-5')
    // No filesystem settings: target-repo hooks/allow rules must never load
    expect(o.settingSources).toEqual([])
    expect(o.permissionMode).toBe('default')
    expect(o.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'WebFetch', 'WebSearch', 'Task']))
    expect(o.mcpServers).toEqual({})
    expect(o.strictMcpConfig).toBe(true)
    expect(o.maxTurns).toBe(80)
    expect(o.abortController).toBeInstanceOf(AbortController)
    expect(o.systemPrompt).toMatchObject({ type: 'preset', preset: 'claude_code' })
    expect((o.systemPrompt as { append: string }).append).toMatch(/do not implement/i)

    const canUseTool = o.canUseTool!
    const sig = { signal: new AbortController().signal }
    expect((await canUseTool('Write', { file_path: join(repo, 'src', 'x.ts') }, sig)).behavior).toBe('deny')
    expect((await canUseTool('Write', { file_path: join(repo, 'intent', 'checkout-apple-pay', 'spec.md') }, sig)).behavior).toBe('allow')
    expect((await canUseTool('Bash', { command: 'rm -rf /' }, sig)).behavior).toBe('deny')
  })

  it('enforces the same policy in a PreToolUse hook (project settings cannot pre-approve)', async () => {
    const fake = fakeQuery()
    await run(fake)
    const matcher = fake.calls[0]!.options!.hooks!.PreToolUse![0]!
    const hook = matcher.hooks[0]!
    const sig = { signal: new AbortController().signal }
    const denied = await hook({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(repo, 'README.md') }, tool_use_id: 'u1' } as never, 'u1', sig)
    expect(denied).toMatchObject({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' } })
    const allowed = await hook({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: join(repo, 'README.md') }, tool_use_id: 'u2' } as never, 'u2', sig)
    expect(allowed).toEqual({})
  })

  it('uses an installed Claude Code binary only when claudeCodePath is set', async () => {
    const bundled = fakeQuery()
    await run(bundled)
    expect(bundled.calls[0]!.options!).not.toHaveProperty('pathToClaudeCodeExecutable')

    const installed = fakeQuery()
    await run(installed, { claudeCodePath: '/home/me/.local/bin/claude' })
    expect(installed.calls[0]!.options!.pathToClaudeCodeExecutable).toBe('/home/me/.local/bin/claude')
  })

  it('configures the GitHub MCP server only with a token', async () => {
    const fake = fakeQuery()
    await run(fake, { githubToken: 'ghp_test' })
    expect(fake.calls[0]!.options!.mcpServers).toEqual({
      github: { type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ghp_test' } }
    })
    expect((fake.calls[0]!.options!.systemPrompt as { append: string }).append).toContain('mcp__github__')
  })

  it('maps SDK messages to compact events and returns the pack files', async () => {
    const { events, files, result } = await run(fakeQuery())
    const kinds = events.map(e => e.kind)
    // writer start, writer done, agent init
    expect(kinds).toEqual(['status', 'status', 'status', 'text', 'tool', 'result'])
    expect(events.every(e => typeof e.at === 'string' && !Number.isNaN(Date.parse(e.at)))).toBe(true)
    expect(events[2]!.text).toContain('claude-opus-5-5')
    expect(events[3]!.text.length).toBeLessThanOrEqual(501)
    expect(events[4]!.text).toBe('Write intent/checkout-apple-pay/INTENT.md')
    expect(events[5]!.text).toContain('7 turns')
    expect(events[5]!.text).toContain('$0.4321')
    expect(result).toMatchObject({ status: 'success', turns: 7, costUsd: 0.4321 })
    expect(files).toEqual(['INTENT.md', 'context/.generated', 'context/codebase.md', 'context/notebook.md', 'context/sources.md'])
  })

  it('emits denied events for refused tool calls', async () => {
    const fake = fakeQuery()
    const { events } = await run(fake)
    const before = events.length
    await fake.calls[0]!.options!.canUseTool!('Bash', { command: 'ls' }, { signal: new AbortController().signal })
    expect(events).toHaveLength(before + 1)
    expect(events.at(-1)).toMatchObject({ kind: 'denied' })
    expect(events.at(-1)!.text).toContain('Bash')
  })

  it('marks the result as an error when INTENT.md was not written', async () => {
    const { result, events } = await run(fakeQuery({ writeIntent: false }))
    expect(result.status).toBe('error')
    expect(result.message).toContain('INTENT.md')
    expect(events.at(-1)!.kind).toBe('error')
  })

  it('reports SDK error results', async () => {
    const { result, events } = await run(fakeQuery({
      messages: [msg({ type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: 80, total_cost_usd: 1, errors: ['limit'] })]
    }))
    expect(result.status).toBe('error')
    expect(result.message).toContain('error_max_turns')
    expect(events.some(e => e.kind === 'error' && e.text.includes('error_max_turns'))).toBe(true)
  })

  it('forwards the abort signal to the agent', async () => {
    const fake = fakeQuery()
    const ac = new AbortController()
    await run(fake, {
      signal: ac.signal,
      onEvent: (e) => {
        if (e.text.startsWith('Agent started')) ac.abort()
      }
    })
    expect(fake.calls[0]!.abortedAfterInit).toBe(true)
  })

  it('does not start the agent when the writer fails', async () => {
    const fake = fakeQuery()
    await expect(runIntentBuild({
      repoPath: join(repo, 'missing'),
      notebook: notebook(),
      sources: sources(),
      model: 'm',
      query: fake.query,
      onEvent: () => {},
      signal: new AbortController().signal
    })).rejects.toThrow(/Repository not found/)
    expect(fake.calls).toHaveLength(0)
  })
})
