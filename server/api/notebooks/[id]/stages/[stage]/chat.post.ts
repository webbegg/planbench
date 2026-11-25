import { z } from 'zod'
import { STAGE_INFO } from '../../../../../../shared/utils/stages'
import { buildStageChatContext, runStageChat, toModelMessages } from '../../../../../ai/stage-chat'

const body = z.object({
  message: z.string().min(1).max(8000),
  selection: z.string().max(8000).optional()
})

/**
 * One chat turn: persists the user message, streams the raw assistant reply (which may carry
 * `<edit>` blocks) and persists it once complete. Never writes to the stage records.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const stage = getStageParam(event)
  const { message, selection } = await readBodyWith(event, body)
  const { store, notebook, sources, issues, risk, states, state } = await loadStageChat(id, stage)

  if (state.locked) throw createError({ status: 409, message: `Approve ${STAGE_INFO[state.blockedBy!].label} first` })
  if (!state.record) throw createError({ status: 409, message: 'Start the stage first' })

  const { auth, reason } = aiAuth()
  if (auth === 'none') throw createError({ status: 503, message: reason })

  // The version the proposed edits are written against
  const baseFingerprint = state.record.fingerprint
  const history = await store.chatMessages(id, stage)
  const { system } = buildStageChatContext({ notebook, stage, risk, states, sources, selection, issues })
  const messages = toModelMessages(history, message, selection)

  await store.appendChatMessage(id, stage, {
    id: crypto.randomUUID(),
    role: 'user',
    content: message,
    at: new Date().toISOString(),
    ...(selection && { selection })
  })

  return runStageChat({
    model: smartModel(),
    streaming: auth === 'api-key',
    system,
    messages,
    onFinish: async (text) => {
      await store.appendChatMessage(id, stage, {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: text,
        at: new Date().toISOString(),
        baseFingerprint
      })
    }
  })
})
