import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk'
import { createToolPolicy, type ToolPolicy } from '../intent/agent-policy'

/** Repository tools a read-only agent may use. */
export const READ_ONLY_TOOLS = ['Read', 'Grep', 'Glob']
export const DISALLOWED_TOOLS = ['Bash', 'BashOutput', 'KillShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task']

function policyHook(policy: ToolPolicy): HookCallback {
  return async (input, _id, { signal }) => {
    if (input.hook_event_name !== 'PreToolUse') return {}
    const toolInput = (input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {}) as Record<string, unknown>
    const decision = await policy(input.tool_name, toolInput, { signal })
    if (decision.behavior === 'allow') return {}
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.message } }
  }
}

export interface ReadOnlyAgentOptions {
  repoPath: string
  model: string
  systemAppend: string
  abortController: AbortController
  claudeCodePath?: string
  maxTurns: number
  /** SDK-internal tools to allow besides the repository tools (e.g. `StructuredOutput`). */
  allowTools?: string[]
  onDenied?: (message: string) => void
}

/**
 * Agent SDK options for an agent that may only read the repository: Read/Grep/Glob inside
 * `repoPath` (the intent-build policy without a writable folder, applied both as `canUseTool`
 * and a PreToolUse hook), no shell, no web, no repo settings, hooks or MCP servers.
 */
export function readOnlyAgentOptions(o: ReadOnlyAgentOptions): Options {
  const base = createToolPolicy({ repoPath: o.repoPath })
  const policy: ToolPolicy = async (name, toolInput, options) => {
    if (o.allowTools?.includes(name)) return { behavior: 'allow', updatedInput: toolInput }
    const decision = await base(name, toolInput, options)
    if (decision.behavior === 'deny') o.onDenied?.(decision.message)
    return decision
  }
  return {
    cwd: o.repoPath,
    model: o.model,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: o.systemAppend },
    tools: READ_ONLY_TOOLS,
    disallowedTools: DISALLOWED_TOOLS,
    // No filesystem settings or MCP servers: a repo's .claude/settings.json could add hooks or allow rules
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: {},
    canUseTool: policy,
    hooks: { PreToolUse: [{ hooks: [policyHook(policy)], onFailure: 'block' }] },
    permissionMode: 'default',
    persistSession: false,
    maxTurns: o.maxTurns,
    abortController: o.abortController,
    ...(o.claudeCodePath ? { pathToClaudeCodeExecutable: o.claudeCodePath } : {})
  }
}

/** "Read src/pay.ts" for a tool_use block, with repo paths made relative. */
export function describeToolUse(repoPath: string, name: string, input: Record<string, unknown> = {}) {
  const target = [input.file_path, input.pattern, input.path].find(v => typeof v === 'string') as string | undefined
  if (!target) return name
  return `${name} ${target.startsWith(`${repoPath}/`) || target === repoPath ? target.slice(repoPath.length + 1) || '.' : target}`
}

/** Tool uses in an SDK assistant message. */
export function toolUses(message: unknown): { name: string, input: Record<string, unknown> }[] {
  const content = (message as { message?: { content?: unknown } } | undefined)?.message?.content
  return (Array.isArray(content) ? content : [])
    .filter((b): b is { type: string, name: string, input?: Record<string, unknown> } => b?.type === 'tool_use' && typeof b.name === 'string')
    .map(b => ({ name: b.name, input: b.input ?? {} }))
}

/** Error text of a failed SDK result, or undefined on success. */
export function resultError(result: Record<string, unknown>): string | undefined {
  if (result.subtype === 'success' && !result.is_error) return undefined
  const errors = Array.isArray(result.errors) && result.errors.length ? (result.errors as string[]).join('; ') : (typeof result.result === 'string' ? result.result : '')
  return `${String(result.subtype)}${errors ? ` (${errors})` : ''}`
}
