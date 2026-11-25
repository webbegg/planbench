import { generateText, NoObjectGeneratedError, Output } from 'ai'
import type { LanguageModel } from 'ai'
import { z } from 'zod'
import type { Source } from '../../shared/types/notebook'
import { sourceDocuments } from './prompts'

export const MAX_QUESTIONS = 12

// No `.max()` here: array-length constraints are not reliably supported by provider
// structured outputs, so the cap is stated in the prompt and enforced after parsing.
export const openQuestionsSchema = z.object({
  questions: z.array(z.object({
    question: z.string().describe('The clarifying question, phrased so the product owner can answer it directly.'),
    why: z.string().describe('Why it blocks planning: the ambiguity, contradiction, or missing information.'),
    sourceIds: z.array(z.string()).describe('Ids of the sources involved, e.g. "abc123" for src:abc123. Empty if none.')
  }))
})

export const INVALID_QUESTIONS_MESSAGE = 'The model did not return the open questions as valid JSON (tried twice).'

/** The model's reply could not be parsed as `openQuestionsSchema`, even after one retry. */
export class OpenQuestionsFormatError extends Error {
  constructor(options?: ErrorOptions) {
    super(INVALID_QUESTIONS_MESSAGE, options)
    this.name = 'OpenQuestionsFormatError'
  }
}

export type OpenQuestion = z.infer<typeof openQuestionsSchema>['questions'][number]

export interface OpenQuestionsInput {
  /** Markdown export of the notebook (resource blocks appear as `[src:<id>]`). */
  notebookMarkdown: string
  sources: Source[]
}

export interface OpenQuestionsOptions {
  model: LanguageModel
  maxChars?: number
  abortSignal?: AbortSignal
}

const INSTRUCTIONS = `You help a software developer prepare to plan and implement the feature described by the notebook above, using the source documents as context.

<instructions>
List the clarifying questions that must be answered before the implementation can be planned. Look for:
- ambiguities in the goal, scope, or behaviour;
- contradictions between sources (or between a source and the notebook);
- missing acceptance criteria or success metrics;
- unknown constraints that block planning (technical, design, data, security, deadlines, dependencies).

Rules:
- Do not ask about anything the sources or the notebook already answer.
- Cite the sources involved in each question by id in "sourceIds" (the id after "src:", without the prefix).
- Return at most ${MAX_QUESTIONS} questions, most blocking first. Return an empty list if nothing is unclear.
</instructions>`

/** Finds clarifying questions that block planning the notebook's feature. */
export async function findOpenQuestions(input: OpenQuestionsInput, options: OpenQuestionsOptions): Promise<OpenQuestion[]> {
  const prompt = [
    sourceDocuments(input.sources, { maxChars: options.maxChars }),
    `<notebook>\n${input.notebookMarkdown}\n</notebook>`,
    INSTRUCTIONS
  ].join('\n\n')

  const generate = () => generateText({
    model: options.model,
    abortSignal: options.abortSignal,
    maxOutputTokens: 4000,
    output: Output.object({ schema: openQuestionsSchema, name: 'open_questions' }),
    prompt
  })

  // Models without native structured output (the Claude Code login mode) can reply with prose: retry once.
  let result: Awaited<ReturnType<typeof generate>>
  try {
    result = await generate()
  } catch (error) {
    if (!NoObjectGeneratedError.isInstance(error)) throw error
    try {
      result = await generate()
    } catch (retryError) {
      if (NoObjectGeneratedError.isInstance(retryError)) throw new OpenQuestionsFormatError({ cause: retryError })
      throw retryError
    }
  }
  const { output } = result

  const known = new Set(input.sources.map(source => source.id))
  return output.questions.slice(0, MAX_QUESTIONS).map(question => ({
    ...question,
    sourceIds: [...new Set(question.sourceIds.map(id => id.replace(/^src:/, '')))].filter(id => known.has(id))
  }))
}
