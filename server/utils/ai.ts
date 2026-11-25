import { anthropic } from '@ai-sdk/anthropic'
import { resolveAiAuth } from '../ai/auth'
import { createClaudeCodeModel } from '../ai/claude-code-model'
import type { QueryFn } from '../intent/types'

// `api-key`: the Anthropic provider reads ANTHROPIC_API_KEY (the Claude Agent SDK uses the same key).
// `claude-code`: the unmodified Claude Code binary authenticates with its own login; this app never reads it.

/** The resolved AI auth mode (NUXT_AI_AUTH + ANTHROPIC_API_KEY + NUXT_ALLOWED_HOSTS). */
export function aiAuth() {
  const config = useRuntimeConfig()
  return resolveAiAuth({ env: process.env, mode: config.ai.auth, allowedHosts: config.allowedHosts })
}

/** Optional path to an installed `claude` binary (NUXT_AI_CLAUDE_CODE_PATH). */
export function claudeCodePath() {
  return useRuntimeConfig().ai.claudeCodePath || undefined
}

// Loads the Agent SDK only when a Claude Code call actually runs.
const lazyQuery: QueryFn = params => (async function* () {
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  yield* query(params)
})()

function model(modelId: string) {
  if (aiAuth().auth === 'claude-code') {
    return createClaudeCodeModel({ modelId, query: lazyQuery, pathToClaudeCodeExecutable: claudeCodePath() })
  }
  return anthropic(modelId)
}

/** Small, fast model for inline completions and per-source summaries. */
export function fastModel() {
  return model(useRuntimeConfig().ai.fastModel)
}

/** Stronger model for notebook-level synthesis (clarifying questions). */
export function smartModel() {
  return model(useRuntimeConfig().ai.model)
}
