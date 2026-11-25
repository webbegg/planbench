import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ModelMessage } from 'ai'
import type { QueryFn } from '../agents/types'
import { encodeChatEvent } from '../../shared/utils/chat-events'
import { describeToolUse, readOnlyAgentOptions, resultError, toolUses } from './repo-agent'

/** The repo's own guides for agents and its glossary, read in this order when present. */
export const CONSTITUTION_FILES = ['AGENTS.md', 'CLAUDE.md', 'CONTEXT.md', 'GLOSSARY.md']
export const CONSTITUTION_MAX_CHARS = 6000
const MAX_TURNS = 25

export interface RepoFile {
  path: string
  text: string
}

/** Root-level guide files, each capped; links are skipped so a repo cannot pull in outside files. */
export async function readConstitution(repoPath: string): Promise<RepoFile[]> {
  const files: RepoFile[] = []
  for (const path of CONSTITUTION_FILES) {
    const full = join(repoPath, path)
    const info = await lstat(full).catch(() => undefined)
    if (!info?.isFile()) continue
    const text = (await readFile(full, 'utf8')).trim()
    if (!text) continue
    files.push({ path, text: text.length > CONSTITUTION_MAX_CHARS ? `${text.slice(0, CONSTITUTION_MAX_CHARS)}\n[truncated]` : text })
  }
  return files
}

function contentText(content: ModelMessage['content']) {
  if (typeof content === 'string') return content
  return content.map(part => ('text' in part && typeof part.text === 'string' ? part.text : '')).join('')
}

/** The thread as one prompt (the Agent SDK takes a single user turn). */
function transcript(messages: ModelMessage[]) {
  const turns = messages.map(m => `<${m.role}>\n${contentText(m.content).trim()}\n</${m.role}>`)
  return `<conversation>\n${turns.join('\n')}\n</conversation>\n\nReply to the last user message, following the rules in your instructions. Your final message is shown to the user as your reply.`
}

export interface RunRepoChatOptions {
  repoPath: string
  model: string
  /** Stage chat context (documents + rules); appended to the agent's system prompt. */
  system: string
  messages: ModelMessage[]
  query: QueryFn
  claudeCodePath?: string
  abortSignal?: AbortSignal
  /** "Read src/pay.ts" for each repository lookup. */
  onTool?: (text: string) => void
}

/**
 * Streams a repo chat turn as event lines: each lookup while `run` works, then the reply once
 * `save` has stored it, or an error. `run` gets the callback to report lookups with.
 */
export function repoChatEventStream(
  run: (onTool: (text: string) => void) => Promise<string>,
  save: (text: string) => Promise<void>
): ReadableStream<string> {
  return new ReadableStream<string>({
    async start(controller) {
      const send = (line: string) => {
        try {
          controller.enqueue(line)
        } catch {
          // the client went away
        }
      }
      try {
        const text = await run(tool => send(encodeChatEvent({ type: 'tool', text: tool })))
        await save(text)
        send(encodeChatEvent({ type: 'text', text }))
      } catch (error) {
        send(encodeChatEvent({ type: 'error', message: error instanceof Error ? error.message : String(error) }))
      }
      try {
        controller.close()
      } catch {
        // already closed
      }
    }
  })
}

/**
 * One stage-chat turn answered by a read-only agent in the project repository, so the reply can
 * check the code instead of guessing. Returns the raw reply (with any `<edit>`/`<answer>` blocks).
 */
export async function runRepoChat(o: RunRepoChatOptions): Promise<string> {
  const abortController = new AbortController()
  const onAbort = () => abortController.abort(o.abortSignal?.reason)
  if (o.abortSignal?.aborted) onAbort()
  else o.abortSignal?.addEventListener('abort', onAbort, { once: true })

  const options = readOnlyAgentOptions({
    repoPath: o.repoPath,
    model: o.model,
    systemAppend: o.system,
    abortController,
    claudeCodePath: o.claudeCodePath,
    maxTurns: MAX_TURNS
  })

  let result: Record<string, unknown> | undefined
  try {
    for await (const message of o.query({ prompt: transcript(o.messages), options })) {
      const m = message as SDKMessage & Record<string, unknown>
      if (m.type === 'assistant') for (const use of toolUses(m)) o.onTool?.(describeToolUse(o.repoPath, use.name, use.input))
      else if (m.type === 'result') result = m
    }
  } finally {
    o.abortSignal?.removeEventListener('abort', onAbort)
  }
  if (!result) throw new Error('The chat ended without a reply')
  const failure = resultError(result)
  if (failure) throw new Error(`The chat stopped: ${failure}`)
  return typeof result.result === 'string' ? result.result : ''
}
