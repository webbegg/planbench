import type { Dirent } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { HookCallback, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Notebook, Source } from '../../shared/types/notebook'
import type { StageState } from '../../shared/types/stages'
import { buildIntentPrompt } from './agent-prompt'
import { createToolPolicy, type ToolPolicy } from './agent-policy'
import { writeIntentContext } from './writer'

export type IntentEventKind = 'status' | 'text' | 'tool' | 'denied' | 'result' | 'error'

export interface IntentEvent {
  at: string
  kind: IntentEventKind
  text: string
}

/** The SDK's `query()` (injected so tests can run without an API key). */
export type QueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>, options?: Options }) => AsyncIterable<SDKMessage>

export interface IntentBuildResult {
  status: 'success' | 'error'
  message: string
  costUsd?: number
  turns?: number
}

export interface RunIntentBuildInput {
  repoPath: string
  notebook: Notebook
  sources: Source[]
  /** Planning stage states; written stages are included in `context/notebook.md`. */
  stages?: StageState[]
  githubToken?: string
  /** Optional path to an installed `claude` binary (NUXT_AI_CLAUDE_CODE_PATH); the SDK's bundled one otherwise. */
  claudeCodePath?: string
  model: string
  query: QueryFn
  onEvent: (event: IntentEvent) => void
  signal: AbortSignal
}

export const GITHUB_MCP_URL = 'https://api.githubcopilot.com/mcp/'
export const DISALLOWED_TOOLS = ['Bash', 'BashOutput', 'KillShell', 'WebFetch', 'WebSearch', 'Task', 'NotebookEdit']
const MAX_TURNS = 80
const TEXT_LIMIT = 500

function truncate(text: string, limit = TEXT_LIMIT): string {
  const flat = text.trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

/** `PreToolUse` hook enforcing the policy on every call, including ones project settings would pre-approve. */
function policyHook(policy: ToolPolicy): HookCallback {
  return async (input, _toolUseID, { signal }) => {
    if (input.hook_event_name !== 'PreToolUse') return {}
    const toolInput = (input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {}) as Record<string, unknown>
    const decision = await policy(input.tool_name, toolInput, { signal })
    if (decision.behavior === 'allow') return {}
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.message } }
  }
}

/** Every file under `dir`, relative and `/`-separated, excluding the source snapshots. Symlinks are not followed. */
export async function listIntentFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  async function walk(current: string) {
    let entries: Dirent[]
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(current, entry.name)
      const rel = relative(dir, path).split(sep).join('/')
      if (rel === 'context/sources') continue
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) out.push(rel)
    }
  }
  await walk(dir)
  return out.sort()
}

export async function runIntentBuild(input: RunIntentBuildInput): Promise<{ files: string[], result: IntentBuildResult }> {
  const { repoPath, notebook, sources, stages, githubToken, claudeCodePath, model, query, onEvent, signal } = input
  const emit = (kind: IntentEventKind, text: string) => onEvent({ at: new Date().toISOString(), kind, text })
  const display = (path: unknown) => {
    if (typeof path !== 'string') return ''
    const rel = isAbsolute(path) ? relative(repoPath, path) : path
    return rel && !rel.startsWith('..') ? rel.split(sep).join('/') : path
  }

  emit('status', 'Writing notebook and source snapshots')
  const { dir, written } = await writeIntentContext({ repoPath, notebook, sources, stages })
  const intentRelDir = relative(repoPath, dir).split(sep).join('/')
  emit('status', `Wrote ${written.length} context files to ${intentRelDir}/context/`)

  const basePolicy = createToolPolicy({ repoPath, intentDir: dir })
  const policy: ToolPolicy = async (toolName, toolInput, options) => {
    const decision = await basePolicy(toolName, toolInput, options)
    if (decision.behavior === 'deny') emit('denied', decision.message)
    return decision
  }

  const { systemAppend, prompt } = buildIntentPrompt({ notebook, sources, intentRelDir, githubMcp: Boolean(githubToken) })

  const abortController = new AbortController()
  const onAbort = () => abortController.abort(signal.reason)
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })

  const options: Options = {
    cwd: repoPath,
    model,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: systemAppend },
    // Load no filesystem settings: a target repo's .claude/settings.json could define hooks (shell
    // commands) or allow rules. The prompt tells the agent to Read CLAUDE.md / AGENTS.md itself.
    settingSources: [],
    canUseTool: policy,
    hooks: { PreToolUse: [{ hooks: [policyHook(policy)], onFailure: 'block' }] },
    permissionMode: 'default',
    disallowedTools: DISALLOWED_TOOLS,
    mcpServers: githubToken
      ? { github: { type: 'http', url: GITHUB_MCP_URL, headers: { Authorization: `Bearer ${githubToken}` } } }
      : {},
    // Ignore .mcp.json / user MCP servers: only the servers configured above
    strictMcpConfig: true,
    abortController,
    maxTurns: MAX_TURNS,
    ...(claudeCodePath ? { pathToClaudeCodeExecutable: claudeCodePath } : {})
  }

  let result: IntentBuildResult | undefined
  try {
    for await (const message of query({ prompt, options })) {
      const m = message as SDKMessage & Record<string, unknown>
      if (m.type === 'system' && m.subtype === 'init') {
        const mcp = (m.mcp_servers as Array<{ name: string, status: string }> | undefined) ?? []
        const servers = mcp.length ? `, MCP: ${mcp.map(s => `${s.name} ${s.status}`).join(', ')}` : ''
        emit('status', `Agent started (${String(m.model)}, ${(m.tools as unknown[] | undefined)?.length ?? 0} tools${servers})`)
      } else if (m.type === 'system' && m.subtype === 'compact_boundary') {
        emit('status', 'Context compacted')
      } else if (m.type === 'assistant') {
        const content = (m.message as { content?: unknown } | undefined)?.content
        for (const block of Array.isArray(content) ? content : []) {
          const b = block as { type?: string, text?: string, name?: string, input?: Record<string, unknown> }
          if (b.type === 'text' && b.text?.trim()) emit('text', truncate(b.text))
          else if (b.type === 'tool_use' && b.name) {
            const i = b.input ?? {}
            const target = display(i.file_path ?? i.notebook_path ?? i.path) || (typeof i.pattern === 'string' ? i.pattern : '')
            emit('tool', target ? `${b.name} ${target}` : b.name)
          }
        }
        if (typeof m.error === 'string') emit('error', `Assistant error: ${m.error}`)
      } else if (m.type === 'result') {
        const turns = typeof m.num_turns === 'number' ? m.num_turns : undefined
        const costUsd = typeof m.total_cost_usd === 'number' ? m.total_cost_usd : undefined
        const stats = [turns !== undefined && `${turns} turns`, costUsd !== undefined && `$${costUsd.toFixed(4)}`].filter(Boolean).join(' · ')
        if (m.subtype === 'success' && !m.is_error) {
          result = { status: 'success', message: 'Agent finished', costUsd, turns }
          emit('result', stats ? `Agent finished (${stats})` : 'Agent finished')
        } else {
          const errors = Array.isArray(m.errors) ? (m.errors as string[]).join('; ') : (typeof m.result === 'string' ? m.result : '')
          const message = truncate(`Agent stopped: ${String(m.subtype)}${errors ? ` (${errors})` : ''}`)
          result = { status: 'error', message, costUsd, turns }
          emit('error', stats ? `${message} [${stats}]` : message)
        }
      }
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
  }

  result ??= { status: 'error', message: 'The agent ended without a result' }
  const files = await listIntentFiles(dir)
  if (result.status === 'success') {
    const intent = await lstat(join(dir, 'INTENT.md')).catch(() => null)
    if (!intent?.isFile()) {
      result = { ...result, status: 'error', message: `The agent did not write ${intentRelDir}/INTENT.md` }
      emit('error', result.message)
    }
  }
  return { files, result }
}
