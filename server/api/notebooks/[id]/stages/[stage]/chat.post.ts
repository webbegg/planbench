import { createTextStreamResponse } from 'ai'
import { z } from 'zod'
import { STAGE_INFO } from '../../../../../../shared/utils/stages'
import { repoChatEventStream, runRepoChat } from '../../../../../ai/repo-chat'
import { CHAT_EVENTS_HEADER } from '../../../../../../shared/utils/chat-events'
import { buildStageChatContext, runStageChat, toModelMessages } from '../../../../../ai/stage-chat'

const body = z.object({
  message: z.string().min(1).max(8000),
  selection: z.string().max(8000).optional(),
  /** Project notebooks: answer through a read-only agent that can look things up in the repo (default). */
  readRepo: z.boolean().optional()
})

/**
 * One chat turn: persists the user message, streams the raw assistant reply (which may carry
 * `<edit>` blocks) and persists it once complete. Never writes to the stage records or the repo.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const stage = getStageParam(event)
  const { message, selection, readRepo = true } = await readBodyWith(event, body)
  const { store, notebook, sources, issues, repo, risk, states, state } = await loadStageChat(id, stage)

  if (state.locked) throw createError({ status: 409, message: `Approve ${STAGE_INFO[state.blockedBy!].label} first` })
  if (!state.record) throw createError({ status: 409, message: 'Start the stage first' })

  const { auth, reason } = aiAuth()
  if (auth === 'none') throw createError({ status: 503, message: reason })

  // The version the proposed edits are written against
  const baseFingerprint = state.record.fingerprint
  const history = await store.chatMessages(id, stage)
  const canRead = !!repo && readRepo
  const { system } = buildStageChatContext({
    notebook, stage, risk, states, sources, selection, issues,
    ...(repo && { repo: { name: repo.name, files: repo.files, canRead } })
  })
  const messages = toModelMessages(history, message, selection)

  await store.appendChatMessage(id, stage, {
    id: crypto.randomUUID(),
    role: 'user',
    content: message,
    at: new Date().toISOString(),
    ...(selection && { selection })
  })

  const onFinish = async (text: string) => {
    await store.appendChatMessage(id, stage, {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: text,
      at: new Date().toISOString(),
      baseFingerprint
    })
  }

  if (canRead) {
    // Stop the agent when the client goes away before the reply is sent
    const abort = new AbortController()
    event.node.res.once('close', () => {
      if (!event.node.res.writableEnded) abort.abort()
    })
    const query = (await import('@anthropic-ai/claude-agent-sdk')).query
    const stream = repoChatEventStream(onTool => runRepoChat({
      repoPath: repo.repoPath,
      model: useRuntimeConfig().ai.model,
      system,
      messages,
      query,
      claudeCodePath: claudeCodePath(),
      abortSignal: abort.signal,
      onTool
    }), onFinish)
    // Lookups are sent as they happen; the reply comes whole once the agent is done
    return createTextStreamResponse({ stream, headers: { [CHAT_EVENTS_HEADER]: '1', 'cache-control': 'no-store' } })
  }

  return runStageChat({
    model: smartModel(),
    streaming: auth === 'api-key',
    system,
    messages,
    onFinish
  })
})
