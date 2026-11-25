import { createTextStreamResponse, generateText, streamText } from 'ai'
import type { LanguageModel, ModelMessage } from 'ai'
import type { Notebook, Source } from '../../shared/types/notebook'
import type { ContextChip, StageChatMessage } from '../../shared/types/stage-chat'
import { openQuestions, type PlanIssue } from '../../shared/types/issue'
import type { RiskLevel, StageKey, StageState } from '../../shared/types/stages'
import { ANSWER_FORMAT_EXAMPLE, EDIT_FORMAT_EXAMPLE } from '../../shared/utils/stage-edits'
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
  /** The feature's tickets; the open grilling/research ones are worked through in the first stage. */
  issues?: PlanIssue[]
  /** Project repository: its guide files, and whether this turn may read it (read-only agent). */
  repo?: { name: string, files: { path: string, text: string }[], canRead: boolean }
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

function questionList(open: PlanIssue[]) {
  return open.map((issue) => {
    const lines = [
      `<question issue="${issue.file}" type="${issue.type}"${issue.blocking ? ' blocking="yes"' : ''}>`,
      issue.question ?? issue.title,
      ...(issue.why ? [`Why it matters: ${issue.why}`] : []),
      ...(issue.recommendation ? [`Recommended answer: ${issue.recommendation}`] : []),
      ...(issue.options?.length
        ? ['Options:', ...issue.options.map(o => `${o.key}. ${o.label}${o.consequence ? ` — ${o.consequence}` : ''}${o.key === issue.recommended ? ' (recommended)' : ''}`)]
        : []),
      '</question>'
    ]
    return lines.join('\n')
  }).join('\n')
}

const GRILLING_RULES = [
  'Grilling: work through <open_questions> one question at a time, in the listed order (blocking first). Ask exactly one question per reply, with your recommended answer and why, so the user can accept it or correct it. When a question lists options, present the options by letter ("A. …") so the user can answer with a letter.',
  `When the user answers (or accepts your recommendation), record it with an answer block, then ask the next open question:\n${ANSWER_FORMAT_EXAMPLE}`,
  'Only record what the user actually said or accepted; never answer a question on their behalf. For a research question you can answer from the documents, propose the answer and let the user confirm it.',
  'When a recorded answer is a finding this stage should hold, also propose an edit that records it in the document.'
]

const REPO_RULES = [
  'You can read the project repository with Read, Grep and Glob (read-only). Look things up when the answer depends on the code instead of guessing; read only what the question needs.',
  'Cite code as `path:line`. Your final message is the reply: keep tool chatter out of it.'
]

function rules(stage: StageKey, hasSelection: boolean, grilling: boolean, canRead: boolean) {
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
  if (canRead) lines.push(...REPO_RULES)
  if (grilling) lines.push(...GRILLING_RULES)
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
  // Grilling happens in the first stage of the pipeline (Research, or Quick at low risk)
  const open = stagesFor(risk)[0] === stage ? openQuestions(input.issues ?? []) : []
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

  const { repo } = input
  if (repo) {
    const guides = repo.files.map(f => `<file path="${f.path}">\n${f.text}\n</file>`).join('\n')
    parts.push(section('repository', guides || '(no AGENTS.md, CLAUDE.md or CONTEXT.md)', ` name="${repo.name.replace(/"/g, '')}"`))
    chips.push({
      kind: 'repo',
      label: repo.name,
      included: true,
      tokens: tokens(guides),
      note: repo.canRead ? `${repo.files.map(f => f.path).join(', ') || 'No guide files'} + read-only lookups` : 'Repo guides only (reading is off)'
    })
  }

  if (open.length) {
    const list = questionList(open)
    parts.push(section('open_questions', list))
    chips.push({ kind: 'questions', label: `${open.length} open question${open.length === 1 ? '' : 's'}`, included: true, tokens: tokens(list), note: 'Tickets from triage, blocking first' })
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
  const system = [parts.join('\n\n'), role, rules(stage, !!selection, open.length > 0, !!repo?.canRead)].join('\n\n')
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
