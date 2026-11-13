import { anthropic } from '@ai-sdk/anthropic'

// The Anthropic provider reads ANTHROPIC_API_KEY from the environment; the same key is used by the Claude Agent SDK.

/** Small, fast model for inline completions and per-source summaries. */
export function fastModel() {
  return anthropic(useRuntimeConfig().ai.fastModel)
}

/** Stronger model for notebook-level synthesis (clarifying questions). */
export function smartModel() {
  return anthropic(useRuntimeConfig().ai.model)
}
