import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { QueryFn } from '../../server/agents/types'
import { CONSTITUTION_MAX_CHARS, readConstitution, runRepoChat } from '../../server/ai/repo-chat'

let repo: string
let outside: string
beforeEach(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), 'repo-chat-')))
  outside = await realpath(await mkdtemp(join(tmpdir(), 'repo-chat-out-')))
  await mkdir(join(repo, 'src'))
  await writeFile(join(repo, 'src', 'pay.ts'), 'export {}')
})
afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

describe('readConstitution', () => {
  it('reads the agent guides and glossary the repo has, in a fixed order', async () => {
    await writeFile(join(repo, 'CONTEXT.md'), '# Glossary\nOrder: a purchase')
    await writeFile(join(repo, 'AGENTS.md'), 'Use pnpm.')
    expect(await readConstitution(repo)).toEqual([
      { path: 'AGENTS.md', text: 'Use pnpm.' },
      { path: 'CONTEXT.md', text: '# Glossary\nOrder: a purchase' }
    ])
  })

  it('caps long files and skips links, so a repo cannot pull in files from elsewhere', async () => {
    await writeFile(join(outside, 'secret.md'), 'SECRET')
    await symlink(join(outside, 'secret.md'), join(repo, 'CLAUDE.md'))
    await writeFile(join(repo, 'AGENTS.md'), 'x'.repeat(CONSTITUTION_MAX_CHARS + 500))
    const files = await readConstitution(repo)
    expect(files.map(f => f.path)).toEqual(['AGENTS.md'])
    expect(files[0]!.text.length).toBeLessThan(CONSTITUTION_MAX_CHARS + 40)
    expect(files[0]!.text).toMatch(/\[truncated\]$/)
  })

  it('returns nothing for a repo without guides', async () => {
    expect(await readConstitution(repo)).toEqual([])
  })
})

describe('runRepoChat', () => {
  const msg = (m: Record<string, unknown>) => m as unknown as SDKMessage
  function fakeQuery(result: Record<string, unknown>, before: SDKMessage[] = []) {
    const calls: Array<{ prompt: string, options: Options }> = []
    const query: QueryFn = (params) => {
      calls.push({ prompt: params.prompt as string, options: params.options! })
      return (async function* () {
        yield msg({ type: 'system', subtype: 'init', model: 'm', tools: ['Read'], mcp_servers: [] })
        yield* before
        yield msg({ type: 'result', subtype: 'success', is_error: false, num_turns: 2, ...result })
      })()
    }
    return { query, calls }
  }
  const base = {
    model: 'claude-x',
    system: 'STAGE-CONTEXT',
    messages: [
      { role: 'user' as const, content: 'Where is checkout?' },
      { role: 'assistant' as const, content: 'In src/pay.ts.' },
      { role: 'user' as const, content: 'Does it validate limits?' }
    ]
  }

  it('answers through a read-only agent in the repo, with the stage context and the conversation', async () => {
    const { query, calls } = fakeQuery({ result: 'No. <edit><find></find><replace>x</replace></edit>' }, [
      msg({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: join(repo, 'src', 'pay.ts') } }] } })
    ])
    const tools: string[] = []
    const text = await runRepoChat({ ...base, repoPath: repo, query, onTool: t => tools.push(t) })
    expect(text).toBe('No. <edit><find></find><replace>x</replace></edit>')
    expect(tools).toEqual(['Read src/pay.ts'])
    const { prompt, options } = calls[0]!
    expect(options.cwd).toBe(repo)
    expect(options.tools).toEqual(['Read', 'Grep', 'Glob'])
    expect(options.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Write', 'Edit', 'WebFetch', 'Task']))
    expect(options.settingSources).toEqual([])
    expect(options.strictMcpConfig).toBe(true)
    expect(options.persistSession).toBe(false)
    expect(options.systemPrompt).toMatchObject({ type: 'preset', append: expect.stringContaining('STAGE-CONTEXT') })
    expect(prompt.indexOf('Where is checkout?')).toBeLessThan(prompt.indexOf('Does it validate limits?'))
    expect(prompt).toContain('In src/pay.ts.')
  })

  it('enforces the read-only policy', async () => {
    const { query, calls } = fakeQuery({ result: 'ok' })
    await runRepoChat({ ...base, repoPath: repo, query })
    const canUseTool = calls[0]!.options.canUseTool!
    const ctx = { signal: new AbortController().signal } as Parameters<typeof canUseTool>[2]
    expect((await canUseTool('Read', { file_path: join(repo, 'src', 'pay.ts') }, ctx)).behavior).toBe('allow')
    expect((await canUseTool('Read', { file_path: join(outside, 'x') }, ctx)).behavior).toBe('deny')
    expect((await canUseTool('Write', { file_path: join(repo, 'x.md'), content: 'x' }, ctx)).behavior).toBe('deny')
    expect((await canUseTool('Bash', { command: 'ls' }, ctx)).behavior).toBe('deny')
    expect(calls[0]!.options.hooks?.PreToolUse).toHaveLength(1)
  })

  it('fails when the agent errors', async () => {
    const { query } = fakeQuery({ subtype: 'error_max_turns', is_error: true, errors: ['too long'] })
    await expect(runRepoChat({ ...base, repoPath: repo, query })).rejects.toThrow(/error_max_turns/)
  })
})
