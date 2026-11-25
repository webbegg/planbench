import type { HookCallback, Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { Source } from '../../shared/types/notebook'
import type { TriageGap, TriageResult } from '../../shared/types/triage'
import type { IntentEvent, QueryFn } from '../intent/build'
import { createToolPolicy, type ToolPolicy } from '../intent/agent-policy'
import { stripJsonFence } from './claude-code-model'
import { sourceDocuments } from './prompts'

export const MAX_GAPS = 10
const MAX_TURNS = 40
const TOOLS = ['Read', 'Grep', 'Glob']
const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput'
const DISALLOWED_TOOLS = ['Bash', 'BashOutput', 'KillShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task']

const text = z.string()
export const triageSchema = z.object({
  verdict: z.enum(['ready', 'needs-info']).describe('ready: enough to plan now. needs-info: a blocking question must be answered first.'),
  risk: z.enum(['low', 'normal', 'high']).describe('Recommended planning depth.'),
  summary: text.describe('What the task is, as you understood it, in two or three sentences.'),
  reasons: z.array(text).describe('Why this depth: risk categories hit, blast radius, reversibility. Cite files.'),
  touchedAreas: z.array(z.object({ path: text.describe('Repo-relative file or folder.'), why: text })),
  gaps: z.array(z.object({
    type: z.enum(['grilling', 'research']).describe('grilling: only the requester can answer. research: a fact that documentation or code can settle.'),
    title: text.describe('Short ticket title, at most 8 words.'),
    question: text.describe('One sharp question.'),
    why: text.describe('What planning decision depends on it.'),
    blocking: z.boolean().describe('True when planning cannot start without the answer.'),
    recommendation: text.optional().describe('Your recommended answer, grounded in the repo or the sources.')
  })),
  fog: z.array(text).describe('Areas that will need decisions later but cannot be phrased as a sharp question yet.')
})

export class TriageFormatError extends Error {
  constructor(message = 'Triage did not return a valid assessment.', options?: ErrorOptions) {
    super(message, options)
    this.name = 'TriageFormatError'
  }
}

const clean = (value: string) => value.trim()
const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Validates the model's answer and applies the rules the app relies on (blocking first, verdict, caps). */
export function normalizeTriage(raw: unknown): TriageResult {
  const parsed = triageSchema.safeParse(raw)
  if (!parsed.success) throw new TriageFormatError(`Triage did not return a valid assessment: ${parsed.error.issues[0]?.message ?? 'invalid'}`)
  const out = parsed.data
  const seen = new Set<string>()
  const gaps: TriageGap[] = []
  for (const g of out.gaps) {
    const question = clean(g.question)
    if (!question || seen.has(key(question))) continue
    seen.add(key(question))
    const recommendation = g.recommendation?.trim()
    gaps.push({ type: g.type, title: clean(g.title) || question.slice(0, 60), question, why: clean(g.why), blocking: g.blocking, ...(recommendation && { recommendation }) })
  }
  gaps.sort((a, b) => Number(b.blocking) - Number(a.blocking))
  const kept = gaps.slice(0, MAX_GAPS)
  return {
    verdict: out.verdict === 'needs-info' || kept.some(g => g.blocking) ? 'needs-info' : 'ready',
    risk: out.risk,
    summary: clean(out.summary),
    reasons: out.reasons.map(clean).filter(Boolean),
    touchedAreas: out.touchedAreas.map(a => ({ path: clean(a.path), why: clean(a.why) })).filter(a => a.path),
    gaps: kept,
    fog: out.fog.map(clean).filter(Boolean)
  }
}

export interface TriageInput {
  title: string
  /** The Brief (map.md body). */
  briefMarkdown: string
  sources: Source[]
  /** Tickets already in the feature folder, so triage doesn't ask what is already asked or answered. */
  issues: Array<{ file: string, title: string, type?: string, status?: string }>
}

const SYSTEM = `You are the triage step of a planning workflow. You assess a task before anyone plans it.
You have read-only access to the task's repository (Read, Grep, Glob). You cannot change anything.

Start by reading the repository's own guidance when present: AGENTS.md or CLAUDE.md (conventions), CONTEXT.md or GLOSSARY.md (domain terms), the README. Then look at the code the task is likely to touch. Stay focused: around 25 tool calls is plenty. Never read .env files or secrets.
Grep needs a "type" (e.g. "ts") or a plain extension glob (e.g. "**/*.ts"); narrow by folder with "path", not inside the glob.
When done, give your assessment through the structured output, not as prose.`

const INSTRUCTIONS = `Assess the task above against the repository and answer with the JSON assessment.

1. Summary: restate the task in two or three sentences, in the repository's own terms.
2. Risk (planning depth):
   - high when a mistake is hard to detect, undo or contain: stored data or migrations, security (auth, permissions, secrets), public contracts (API, CLI, config formats), concurrency, delivery (release, CI, dependencies), or an area with no tests;
   - low when the change is small, local, easy to reverse and well covered by tests (one quick plan is enough);
   - normal otherwise.
   Give the reasons, citing files you read.
3. Touched areas: the files or folders the change will likely touch, with why.
4. Gaps: what must be known to write a good plan and is not in the Brief, the sources or the repository.
   - Ask only what the repository and the sources cannot answer; if you found the answer in the code, it is not a gap.
   - "grilling" when only the requester can decide; "research" when documentation or code can settle it.
   - Mark a gap blocking only when planning cannot start without it.
   - Give your recommended answer for each, grounded in what you read.
   - Skip anything an existing ticket already asks. At most ${MAX_GAPS} gaps, most blocking first.
5. Fog: later decisions you can see coming but cannot phrase sharply yet (they go in the map's "Not yet specified"). Keep still-relevant items from the current list.
6. Verdict: "needs-info" when a blocking gap exists, otherwise "ready".`

export function buildTriagePrompt(input: TriageInput) {
  const issues = input.issues.length
    ? input.issues.map(i => `- ${i.file}: ${i.title} (${[i.type, i.status].filter(Boolean).join(', ') || 'open'})`).join('\n')
    : '(none)'
  const prompt = [
    input.sources.length ? sourceDocuments(input.sources) : '',
    `<task title="${input.title.replace(/"/g, '\'')}">\n${input.briefMarkdown.trim() || '(empty)'}\n</task>`,
    `<existing_tickets>\n${issues}\n</existing_tickets>`,
    INSTRUCTIONS
  ].filter(Boolean).join('\n\n')
  return { systemAppend: SYSTEM, prompt }
}

export interface RunTriageOptions {
  repoPath: string
  input: TriageInput
  model: string
  query: QueryFn
  claudeCodePath?: string
  onEvent: (event: IntentEvent) => void
  signal: AbortSignal
}

function policyHook(policy: ToolPolicy): HookCallback {
  return async (input, _id, { signal }) => {
    if (input.hook_event_name !== 'PreToolUse') return {}
    const toolInput = (input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {}) as Record<string, unknown>
    const decision = await policy(input.tool_name, toolInput, { signal })
    if (decision.behavior === 'allow') return {}
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.message } }
  }
}

/** JSON Schema for the CLI's `--json-schema`, which rejects zod's default draft 2020-12 `$schema` reference. */
function outputSchema() {
  const { $schema: _meta, ...schema } = z.toJSONSchema(triageSchema, { target: 'draft-7' }) as Record<string, unknown>
  return schema
}

function parseAnswer(result: Record<string, unknown>) {
  if (result.structured_output !== undefined) return normalizeTriage(result.structured_output)
  const answer = typeof result.result === 'string' ? stripJsonFence(result.result) : ''
  let json: unknown
  try {
    json = JSON.parse(answer)
  } catch (error) {
    throw new TriageFormatError('Triage answered in prose instead of the JSON assessment.', { cause: error })
  }
  return normalizeTriage(json)
}

/** Runs the read-only triage agent in the repository and returns its validated assessment. */
export async function runTriage({ repoPath, input, model, query, claudeCodePath, onEvent, signal }: RunTriageOptions): Promise<TriageResult> {
  const emit = (kind: IntentEvent['kind'], text: string) => onEvent({ at: new Date().toISOString(), kind, text })
  const base = createToolPolicy({ repoPath })
  const policy: ToolPolicy = async (name, toolInput, options) => {
    // The SDK's channel for the `outputFormat` answer, not a repository tool
    if (name === STRUCTURED_OUTPUT_TOOL) return { behavior: 'allow', updatedInput: toolInput }
    const decision = await base(name, toolInput, options)
    if (decision.behavior === 'deny') emit('denied', decision.message)
    return decision
  }
  const { systemAppend, prompt } = buildTriagePrompt(input)

  const abortController = new AbortController()
  const onAbort = () => abortController.abort(signal.reason)
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })

  const options: Options = {
    cwd: repoPath,
    model,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: systemAppend },
    tools: TOOLS,
    disallowedTools: DISALLOWED_TOOLS,
    // No filesystem settings or MCP servers: a repo's .claude/settings.json could add hooks or allow rules
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: {},
    canUseTool: policy,
    hooks: { PreToolUse: [{ hooks: [policyHook(policy)], onFailure: 'block' }] },
    permissionMode: 'default',
    outputFormat: { type: 'json_schema', schema: outputSchema() },
    persistSession: false,
    maxTurns: MAX_TURNS,
    abortController,
    ...(claudeCodePath ? { pathToClaudeCodeExecutable: claudeCodePath } : {})
  }

  let result: Record<string, unknown> | undefined
  try {
    for await (const message of query({ prompt, options })) {
      const m = message as SDKMessage & Record<string, unknown>
      if (m.type === 'system' && m.subtype === 'init') emit('status', `Triage started (${String(m.model)})`)
      else if (m.type === 'assistant') {
        const content = (m.message as { content?: unknown } | undefined)?.content
        for (const block of Array.isArray(content) ? content : []) {
          const b = block as { type?: string, name?: string, input?: Record<string, unknown> }
          if (b.type !== 'tool_use' || !b.name) continue
          const i = b.input ?? {}
          const target = [i.file_path, i.pattern, i.path].find(v => typeof v === 'string') as string | undefined
          emit('tool', target ? `${b.name} ${target.startsWith(repoPath) ? target.slice(repoPath.length + 1) || '.' : target}` : b.name)
        }
      } else if (m.type === 'result') result = m
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
  }

  if (!result) throw new Error('Triage ended without a result')
  if (result.subtype !== 'success' || result.is_error) {
    const errors = Array.isArray(result.errors) && result.errors.length ? (result.errors as string[]).join('; ') : (typeof result.result === 'string' ? result.result : '')
    throw new Error(`Triage stopped: ${String(result.subtype)}${errors ? ` (${errors})` : ''}`)
  }
  const assessment = parseAnswer(result)
  emit('result', `Triage finished: ${assessment.verdict}, ${assessment.risk} risk, ${assessment.gaps.length} gap${assessment.gaps.length === 1 ? '' : 's'}`)
  return assessment
}
