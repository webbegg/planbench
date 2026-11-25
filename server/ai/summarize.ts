import { generateText } from 'ai'
import type { LanguageModel } from 'ai'
import type { Source } from '../../shared/types/notebook'
import { sourceDocument } from './prompts'

export interface SummarizeOptions {
  model: LanguageModel
  /** Per-source character budget (see `DEFAULT_MAX_SOURCE_CHARS`). */
  maxChars?: number
  abortSignal?: AbortSignal
}

const INSTRUCTIONS = `You help a software developer who is planning and implementing a feature. The document above is one of the resources collected for that feature.

<instructions>
1. First, extract the most relevant verbatim quotes from the document for planning the feature (goal, requirements, acceptance criteria, constraints, open points). Copy them exactly, number them, and keep at most 10.
2. Then write a concise summary for the developer: goal, requirements / acceptance criteria, constraints, and open points. Use bullets, and reference the supporting quotes by number, like [1] or [2][3]. Do not invent facts that are not in the document; if a category has nothing, say so in one bullet.

Answer in markdown with exactly these two sections, in this order, and nothing else:

## Key quotes
1. "..."

## Summary
- ...
</instructions>`

/** Generates a per-source summary with supporting quotes, as markdown (`## Summary` then `## Key quotes`). */
export async function summarizeSource(source: Source, options: SummarizeOptions) {
  const { text } = await generateText({
    model: options.model,
    abortSignal: options.abortSignal,
    maxOutputTokens: 1500,
    prompt: `${sourceDocument(source, 1, { maxChars: options.maxChars })}\n\n${INSTRUCTIONS}`
  })
  return formatSummary(text)
}

/** Puts `## Summary` before `## Key quotes` (the model writes quotes first to ground the summary). */
export function formatSummary(text: string) {
  const quotesAt = text.indexOf('## Key quotes')
  const summaryAt = text.indexOf('## Summary')
  if (quotesAt < 0 || summaryAt < 0) return text.trim()
  const quotes = quotesAt < summaryAt ? text.slice(quotesAt, summaryAt) : text.slice(quotesAt)
  const summary = summaryAt < quotesAt ? text.slice(summaryAt, quotesAt) : text.slice(summaryAt)
  return `${summary.trim()}\n\n${quotes.trim()}`
}
