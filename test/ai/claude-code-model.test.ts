import { existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { generateText } from 'ai'
import { describe, expect, it } from 'vitest'
import { createClaudeCodeModel } from '../../server/ai/claude-code-model'
import { findOpenQuestions } from '../../server/ai/questions'
import { summarizeSource } from '../../server/ai/summarize'
import type { QueryFn } from '../../server/agents/types'
import { makeSource } from './helpers'

const msg = (m: Record<string, unknown>) => m as unknown as SDKMessage

function success(result: string) {
  return msg({
    type: 'result',
    subtype: 'success',
    is_error: false,
    num_turns: 1,
    result,
    stop_reason: 'end_turn',
    usage: { input_tokens: 12, output_tokens: 5, cache_read_input_tokens: 3, cache_creation_input_tokens: 0 }
  })
}

interface Call {
  prompt: string
  options: Options
  cwdExisted: boolean
  cwdEntries: string[]
}

/** Fake SDK `query`: yields an assistant message and a result per call, from `replies` in order. */
function fakeQuery(...replies: Array<string | SDKMessage[]>) {
  const calls: Call[] = []
  const query: QueryFn = (params) => {
    const options = params.options!
    const cwd = options.cwd!
    calls.push({ prompt: params.prompt as string, options, cwdExisted: existsSync(cwd), cwdEntries: readdirSync(cwd) })
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)]!
    return (async function* () {
      if (Array.isArray(reply)) {
        yield* reply
        return
      }
      yield msg({ type: 'system', subtype: 'init', model: options.model, tools: [], mcp_servers: [] })
      yield msg({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } })
      yield success(reply)
    })()
  }
  return { query, calls }
}

describe('createClaudeCodeModel', () => {
  it('runs one tool-less turn in an empty temp dir that is removed afterwards', async () => {
    const { query, calls } = fakeQuery('Hello there')
    const model = createClaudeCodeModel({ modelId: 'claude-haiku-5-5', query })
    const { text, usage } = await generateText({ model, system: 'Be brief.', prompt: 'Say hi' })

    expect(text).toBe('Hello there')
    expect(usage.inputTokens).toBe(15)
    expect(usage.outputTokens).toBe(5)

    const [call] = calls
    expect(call!.prompt).toBe('Say hi')
    const o = call!.options
    expect(o.model).toBe('claude-haiku-5-5')
    expect(o.maxTurns).toBe(1)
    expect(o.tools).toEqual([])
    expect(o.settingSources).toEqual([])
    expect(o.strictMcpConfig).toBe(true)
    expect(o.mcpServers).toEqual({})
    expect(o.persistSession).toBe(false)
    expect(o.systemPrompt).toBe('Be brief.')
    expect(o.pathToClaudeCodeExecutable).toBeUndefined()
    expect(o.canUseTool).toBeTypeOf('function')
    const decision = await o.canUseTool!('Read', { file_path: '/etc/passwd' }, { signal: new AbortController().signal, toolUseID: 't1' } as never)
    expect(decision.behavior).toBe('deny')

    expect(o.cwd!.startsWith(tmpdir())).toBe(true)
    expect(call!.cwdExisted).toBe(true)
    expect(call!.cwdEntries).toEqual([])
    expect(existsSync(o.cwd!)).toBe(false)
  })

  it('passes the Claude Code executable path when configured', async () => {
    const { query, calls } = fakeQuery('ok')
    const model = createClaudeCodeModel({ modelId: 'm', query, pathToClaudeCodeExecutable: '/usr/local/bin/claude' })
    await generateText({ model, prompt: 'x' })
    expect(calls[0]!.options.pathToClaudeCodeExecutable).toBe('/usr/local/bin/claude')
  })

  it('forwards aborts to the SDK', async () => {
    const controller = new AbortController()
    const seen: boolean[] = []
    const query: QueryFn = ({ options }) => (async function* () {
      const sdkSignal = options!.abortController!.signal
      seen.push(sdkSignal.aborted)
      controller.abort()
      seen.push(sdkSignal.aborted)
      yield success('ok')
    })()
    const model = createClaudeCodeModel({ modelId: 'm', query })
    await generateText({ model, prompt: 'x', abortSignal: controller.signal, maxRetries: 0 }).catch(() => {})
    expect(seen).toEqual([false, true])
  })

  it('throws on SDK error results and still removes the temp dir', async () => {
    const { query, calls } = fakeQuery([msg({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Not logged in'] })])
    const model = createClaudeCodeModel({ modelId: 'm', query })
    await expect(generateText({ model, prompt: 'x', maxRetries: 0 })).rejects.toThrow(/Claude Code.*error_during_execution.*Not logged in/)
    expect(existsSync(calls[0]!.options.cwd!)).toBe(false)
  })

  it('throws when a success result carries an API error', async () => {
    const { query } = fakeQuery([msg({ type: 'result', subtype: 'success', is_error: true, result: 'Invalid API key · Please run /login' })])
    const model = createClaudeCodeModel({ modelId: 'm', query })
    await expect(generateText({ model, prompt: 'x', maxRetries: 0 })).rejects.toThrow(/Please run \/login/)
  })

  it('does not support streaming', async () => {
    const model = createClaudeCodeModel({ modelId: 'm', query: fakeQuery('x').query })
    await expect(model.doStream({ prompt: [] })).rejects.toThrow(/stream/i)
  })

  it('summarizeSource works end to end', async () => {
    const { query, calls } = fakeQuery('## Key quotes\n1. "Pay with Apple Pay"\n\n## Summary\n- Goal: Apple Pay [1]')
    const model = createClaudeCodeModel({ modelId: 'claude-haiku-5-5', query })
    const summary = await summarizeSource(makeSource({ markdown: 'Pay with Apple Pay' }), { model })
    expect(summary).toBe('## Summary\n- Goal: Apple Pay [1]\n\n## Key quotes\n1. "Pay with Apple Pay"')
    expect(calls[0]!.prompt).toContain('Pay with Apple Pay')
    expect(calls[0]!.prompt).toContain('<instructions>')
  })

  it('findOpenQuestions asks for schema JSON and accepts a fenced reply', async () => {
    const json = JSON.stringify({ questions: [{ question: 'Apple Pay only?', why: 'Unclear', sourceIds: ['src1'] }] })
    const { query, calls } = fakeQuery(`\`\`\`json\n${json}\n\`\`\``)
    const model = createClaudeCodeModel({ modelId: 'claude-sonnet-5-5', query })
    const questions = await findOpenQuestions({ notebookMarkdown: '# Checkout', sources: [makeSource()] }, { model })
    expect(questions).toEqual([{ question: 'Apple Pay only?', why: 'Unclear', sourceIds: ['src1'] }])
    expect(calls[0]!.prompt).toMatch(/only (a |one )?JSON/i)
    expect(calls[0]!.prompt).toContain('"questions"')
  })

  it('findOpenQuestions retries once on invalid JSON', async () => {
    const json = JSON.stringify({ questions: [] })
    const { query, calls } = fakeQuery('Sure! Here are the questions.', json)
    const model = createClaudeCodeModel({ modelId: 'm', query })
    expect(await findOpenQuestions({ notebookMarkdown: '', sources: [] }, { model })).toEqual([])
    expect(calls).toHaveLength(2)
  })

  it('findOpenQuestions throws a clear error when the retry is invalid too', async () => {
    const { query, calls } = fakeQuery('not json', 'still not json')
    const model = createClaudeCodeModel({ modelId: 'm', query })
    await expect(findOpenQuestions({ notebookMarkdown: '', sources: [] }, { model }))
      .rejects.toThrow('The model did not return the open questions as valid JSON (tried twice).')
    expect(calls).toHaveLength(2)
  })
})
