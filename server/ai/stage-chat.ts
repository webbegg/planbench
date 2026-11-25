import { createTextStreamResponse, generateText, streamText } from 'ai'
import type { LanguageModel, ModelMessage } from 'ai'
import type { Notebook, Source } from '../../shared/types/notebook'
import type { ContextChip, StageChatMessage } from '../../shared/types/stage-chat'
import type { RiskLevel, StageKey, StageState } from '../../shared/types/stages'
import { EDIT_FORMAT_EXAMPLE } from '../../shared/utils/stage-edits'
import { stagesFor, STAGE_INFO, upstreamOf } from '../../shared/utils/stages'
import { sourceDocuments } from './prompts'

/** Per-source budget in the chat prompt (smaller than the summaries': the chat also carries the stage documents). */
export const CHAT_MAX_SOURCE_CHARS = 12_000
/** History messages sent to the model with each turn. */
export const CHAT_HISTORY_LIMIT = 20

export interface StageChatContextInput {
  notebook: Notebook
  stage: StageKey
  risk: RiskLevel
  states: StageState[]
  sources: Source[]
  /** Markdown the user attached from the editor selection. */
  selection?: string
}

export interface StageChatContext {
  system: string
  chips: ContextChip[]
}

const WITHHELD_NOTE = 'Later stages are withheld from this stage'

/** Per-stage reminder of what the stage must not contain (it belongs to a later stage). */
const STAGE_BOUNDARY: Partial<Record<StageKey, string>> = {
  research: 'Research states what is true: no requirements, no design and no tasks.',
  spec: 'A specification states what must be true: no architecture, files, libraries or tasks.',
  design: 'A technical design states how the specification is satisfied: no task order or delivery plan.'
}

const tokens = (text: string) => Math.ceil(text.length / 4)

function section(tag: string, body: string, attrs = '') {
  return `<${tag}${attrs}>\n${body.trim() || '(empty)'}\n</${tag}>`
}

function rules(stage: StageKey, hasSelection: boolean) {
  const info = STAGE_INFO[stage]
  const boundary = STAGE_BOUNDARY[stage]
  const lines = [
    `Answer concisely, in the language the user writes in.`,
    `When you change the document, emit one or more edit blocks in exactly this format:\n${EDIT_FORMAT_EXAMPLE}`,
    '`find` must copy exact, unique, contiguous text from <current_stage_document> (prefer whole lines or blocks, and keep it short). An empty `find` appends `replace` at the end of the document.',
    'Never rewrite the whole document in one edit when small edits suffice.',
    'Keep existing INV-/REQ-/AC-/D-/T- ids stable and never renumber them.',
    `Do not write content that belongs to later stages. ${boundary ?? `This is the ${info.label} stage.`}`,
    'Mark guesses and unverified claims with [ASSUMPTION].',
    'Cite sources as [src:<id>] using the ids in <documents>.'
  ]
  if (hasSelection) lines.push('The user attached a selection from the document: focus your answer and edits on it.')
  return `<rules>\n${lines.map(line => `- ${line}`).join('\n')}\n</rules>`
}

/**
 * Context matrix for a stage chat: Brief, the approved upstream stages, the sources,
 * this stage's draft and the selection. Stages after this one are never included:
 * they only appear as withheld chips.
 */
export function buildStageChatContext(input: StageChatContextInput): StageChatContext {
  const { notebook, stage, risk, states, sources, selection } = input
  const info = STAGE_INFO[stage]
  const markdownOf = (key: StageKey) => states.find(s => s.key === key)?.record?.docMarkdown ?? ''

  const chips: ContextChip[] = []
  const parts: string[] = []

  const brief = notebook.docMarkdown ?? ''
  parts.push(section('brief', `# ${notebook.title}\n\n${brief}`))
  chips.push({ kind: 'brief', label: 'Brief', included: true, tokens: tokens(brief) })

  for (const key of upstreamOf(stage, risk)) {
    const markdown = markdownOf(key)
    parts.push(section('upstream_stage', markdown, ` name="${STAGE_INFO[key].label}" status="approved"`))
    chips.push({ kind: 'upstream', label: STAGE_INFO[key].label, included: true, tokens: tokens(markdown), note: 'approved' })
  }

  const renderedSources = sources.length ? sourceDocuments(sources, { maxChars: CHAT_MAX_SOURCE_CHARS }) : ''
  if (renderedSources) parts.push(renderedSources)

  const current = markdownOf(stage)
  parts.push(section('current_stage_document', current))
  chips.push({ kind: 'stage', label: info.label, included: true, tokens: tokens(current), note: 'current draft' })
  if (renderedSources) {
    chips.push({ kind: 'sources', label: `${sources.length} sources`, included: true, tokens: tokens(renderedSources) })
  }

  if (selection) {
    parts.push(section('selection', selection))
    chips.push({ kind: 'selection', label: 'Selection', included: true, tokens: tokens(selection) })
  }

  const order = stagesFor(risk)
  const at = order.indexOf(stage)
  for (const key of at < 0 ? [] : order.slice(at + 1)) {
    chips.push({ kind: 'downstream', label: STAGE_INFO[key].label, included: false, tokens: 0, note: WITHHELD_NOTE })
  }

  const role = `You are a planning partner helping the user write the "${info.label}" stage of a software plan. The question this stage answers: "${info.question}"`
  const system = [parts.join('\n\n'), role, rules(stage, !!selection)].join('\n\n')
  return { system, chips }
}

/** Last `CHAT_HISTORY_LIMIT` messages of the thread plus the new user turn (the selection goes first, quoted). */
export function toModelMessages(history: StageChatMessage[], userMessage: string, selection?: string): ModelMessage[] {
  const past = history.slice(-CHAT_HISTORY_LIMIT).map(m => ({ role: m.role, content: m.content }))
  const quoted = selection ? `${selection.split('\n').map(line => `> ${line}`).join('\n')}\n\n` : ''
  return [...past, { role: 'user', content: `${quoted}${userMessage}` }]
}

export interface RunStageChatOptions {
  model: LanguageModel
  /** True with an API key; the Claude Code login cannot stream, so its reply is sent as one chunk. */
  streaming: boolean
  system: string
  messages: ModelMessage[]
  abortSignal?: AbortSignal
  /** Called with the full reply once it is complete. */
  onFinish: (text: string) => void | Promise<void>
}

/** Runs the chat turn and returns the raw assistant reply as a `text/plain` stream. */
export async function runStageChat(options: RunStageChatOptions): Promise<Response> {
  const { model, system, messages, abortSignal, onFinish } = options
  if (options.streaming) {
    const result = streamText({
      model,
      instructions: system,
      messages,
      abortSignal,
      maxOutputTokens: 4000,
      onFinish: ({ text }) => onFinish(text)
    })
    return createTextStreamResponse({ stream: result.textStream })
  }

  const { text } = await generateText({ model, instructions: system, messages, abortSignal, maxOutputTokens: 4000 })
  await onFinish(text)
  return createTextStreamResponse({
    stream: new ReadableStream<string>({
      start(controller) {
        controller.enqueue(text)
        controller.close()
      }
    })
  })
}
