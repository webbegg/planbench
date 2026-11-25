/**
 * The repo-aware chat's wire format: one JSON event per line. `tool` lines arrive while the agent
 * looks things up in the repository, then one `text` with the whole reply, or one `error`.
 * Responses in this format carry the `CHAT_EVENTS_HEADER` header; plain chat streams raw text.
 */
export type ChatStreamEvent
  = | { type: 'tool', text: string }
    | { type: 'text', text: string }
    | { type: 'error', message: string }

export const CHAT_EVENTS_HEADER = 'x-chat-events'

export function encodeChatEvent(event: ChatStreamEvent): string {
  return `${JSON.stringify(event)}\n`
}

function isEvent(value: unknown): value is ChatStreamEvent {
  if (!value || typeof value !== 'object') return false
  const e = value as Record<string, unknown>
  return ((e.type === 'tool' || e.type === 'text') && typeof e.text === 'string')
    || (e.type === 'error' && typeof e.message === 'string')
}

/** Feed it chunks as they arrive; it returns the complete events so far and keeps partial lines. */
export function createChatEventDecoder() {
  let buffer = ''
  return (chunk: string): ChatStreamEvent[] => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    const events: ChatStreamEvent[] = []
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const parsed: unknown = JSON.parse(line)
        if (isEvent(parsed)) events.push(parsed)
      } catch {
        // not an event line
      }
    }
    return events
  }
}
