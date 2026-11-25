import { describe, expect, it } from 'vitest'
import { createChatEventDecoder, encodeChatEvent } from '../shared/utils/chat-events'
import { repoChatEventStream } from '../server/ai/repo-chat'

async function readAll(stream: ReadableStream<string>) {
  const reader = stream.getReader()
  let out = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return out
    out += value
  }
}

describe('chat event lines', () => {
  it('decodes events split across chunks', () => {
    const decode = createChatEventDecoder()
    const wire = encodeChatEvent({ type: 'tool', text: 'Read src/a.ts' }) + encodeChatEvent({ type: 'text', text: 'Hi\n{not json}' })
    expect(decode(wire.slice(0, 10))).toEqual([])
    expect(decode(wire.slice(10, 40))).toEqual([{ type: 'tool', text: 'Read src/a.ts' }])
    expect(decode(wire.slice(40))).toEqual([{ type: 'text', text: 'Hi\n{not json}' }])
  })

  it('skips lines that are not events', () => {
    expect(createChatEventDecoder()('garbage\n{"type":"nope"}\n{"type":"error","message":"x"}\n')).toEqual([{ type: 'error', message: 'x' }])
  })
})

describe('repoChatEventStream', () => {
  it('sends each repository lookup as it happens, then the reply, saved before it is sent', async () => {
    const saved: string[] = []
    const stream = repoChatEventStream(async (onTool) => {
      onTool('Read src/pay.ts')
      onTool('Grep "limit" in src')
      return 'The limit is **1000**.'
    }, async (text) => {
      saved.push(text)
    })
    const events = createChatEventDecoder()(await readAll(stream))
    expect(events).toEqual([
      { type: 'tool', text: 'Read src/pay.ts' },
      { type: 'tool', text: 'Grep "limit" in src' },
      { type: 'text', text: 'The limit is **1000**.' }
    ])
    expect(saved).toEqual(['The limit is **1000**.'])
  })

  it('reports a failure as an error event and saves nothing', async () => {
    const saved: string[] = []
    const stream = repoChatEventStream(async () => {
      throw new Error('The chat stopped: max turns')
    }, async (text) => {
      saved.push(text)
    })
    expect(createChatEventDecoder()(await readAll(stream))).toEqual([{ type: 'error', message: 'The chat stopped: max turns' }])
    expect(saved).toEqual([])
  })
})
