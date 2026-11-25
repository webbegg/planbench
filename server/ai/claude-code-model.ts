import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { UnsupportedFunctionalityError } from 'ai'
import type { LanguageModel } from 'ai'
import type { QueryFn } from '../intent/types'

type LanguageModelV4 = Extract<LanguageModel, { specificationVersion: 'v4' }>
type CallOptions = Parameters<LanguageModelV4['doGenerate']>[0]
type GenerateResult = Awaited<ReturnType<LanguageModelV4['doGenerate']>>

export interface ClaudeCodeModelOptions {
  /** Claude model id passed to Claude Code (`--model`). */
  modelId: string
  /** The Agent SDK's `query()` (injected so tests run without Claude Code). */
  query: QueryFn
  /** Optional path to an installed `claude` binary; the SDK's bundled one is used otherwise. */
  pathToClaudeCodeExecutable?: string
}

const DEFAULT_SYSTEM = 'You are a helpful assistant. Answer the request directly. You have no tools.'

function flattenPrompt(prompt: CallOptions['prompt']) {
  const system: string[] = []
  const turns: Array<{ role: string, text: string }> = []
  for (const message of prompt) {
    if (message.role === 'system') {
      system.push(message.content)
      continue
    }
    const text: string[] = []
    for (const part of message.content) {
      if (part.type === 'text') text.push(part.text)
      else if (part.type !== 'reasoning') {
        throw new UnsupportedFunctionalityError({ functionality: `${part.type} parts`, message: `The Claude Code login mode only supports text prompts (got a ${part.type} part).` })
      }
    }
    turns.push({ role: message.role, text: text.join('\n') })
  }
  const body = turns.length === 1 && turns[0]!.role === 'user'
    ? turns[0]!.text
    : turns.map(turn => `${turn.role === 'assistant' ? 'Assistant' : 'User'}: ${turn.text}`).join('\n\n')
  return { system: system.join('\n\n'), body }
}

function jsonInstruction(format: CallOptions['responseFormat']) {
  if (format?.type !== 'json') return ''
  const schema = format.schema ? `\n\nJSON schema:\n${JSON.stringify(format.schema)}` : ''
  return `\n\nReply with only a JSON value${format.schema ? ' that matches the JSON schema below' : ''}: no prose, no explanations and no markdown code fences.${schema}`
}

/** Removes a surrounding ```json fence, if any. */
export function stripJsonFence(text: string) {
  const trimmed = text.trim()
  const fenced = /^```[\w-]*\s*\n([\s\S]*?)\n?```$/.exec(trimmed)
  return fenced ? fenced[1]!.trim() : trimmed
}

/**
 * An AI SDK language model that answers through the local Claude Code binary (Agent SDK `query()`), which
 * authenticates with its own login. This module never touches credentials. Each call is a single tool-less
 * turn in a fresh empty temp dir with no settings, MCP servers or saved session.
 */
export function createClaudeCodeModel({ modelId, query, pathToClaudeCodeExecutable }: ClaudeCodeModelOptions): LanguageModelV4 {
  return {
    specificationVersion: 'v4',
    provider: 'claude-code',
    modelId,
    supportedUrls: {},

    async doGenerate(call: CallOptions): Promise<GenerateResult> {
      const { system, body } = flattenPrompt(call.prompt)
      const json = call.responseFormat?.type === 'json'

      const abortController = new AbortController()
      const onAbort = () => abortController.abort(call.abortSignal?.reason)
      if (call.abortSignal?.aborted) onAbort()
      else call.abortSignal?.addEventListener('abort', onAbort, { once: true })

      const cwd = await mkdtemp(join(tmpdir(), 'artifactos-claude-'))
      const options: Options = {
        cwd,
        model: modelId,
        systemPrompt: system || DEFAULT_SYSTEM,
        maxTurns: 1,
        tools: [],
        canUseTool: async () => ({ behavior: 'deny', message: 'Tools are disabled for this request.' }),
        permissionMode: 'default',
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: {},
        persistSession: false,
        abortController,
        ...(pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable } : {})
      }

      let result: (SDKMessage & { type: 'result' }) | undefined
      try {
        for await (const message of query({ prompt: `${body}${jsonInstruction(call.responseFormat)}`, options })) {
          if (message.type === 'result') result = message
        }
      } finally {
        call.abortSignal?.removeEventListener('abort', onAbort)
        await rm(cwd, { recursive: true, force: true })
      }

      if (!result) throw new Error('Claude Code ended without a result.')
      if (result.subtype !== 'success' || result.is_error) {
        const r = result as SDKMessage & { errors?: unknown, result?: unknown }
        const details = Array.isArray(r.errors) && r.errors.length ? r.errors.join('; ') : (typeof r.result === 'string' ? r.result : '')
        throw new Error(`Claude Code failed: ${result.subtype}${details ? ` (${details})` : ''}`)
      }

      const text = json ? stripJsonFence(result.result) : result.result
      const usage = result.usage as Partial<Record<'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens', number>> | undefined
      const noCache = usage?.input_tokens
      const cacheRead = usage?.cache_read_input_tokens
      const cacheWrite = usage?.cache_creation_input_tokens
      return {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: result.stop_reason ?? undefined },
        usage: {
          inputTokens: {
            total: noCache === undefined ? undefined : noCache + (cacheRead ?? 0) + (cacheWrite ?? 0),
            noCache,
            cacheRead,
            cacheWrite
          },
          outputTokens: { total: usage?.output_tokens, text: usage?.output_tokens, reasoning: undefined }
        },
        warnings: []
      }
    },

    async doStream() {
      throw new UnsupportedFunctionalityError({ functionality: 'streaming', message: 'The Claude Code login mode does not support streaming (inline completions need ANTHROPIC_API_KEY).' })
    }
  }
}
