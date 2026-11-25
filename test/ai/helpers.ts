import { MockLanguageModelV4 } from 'ai/test'
import type { Source } from '../../shared/types/notebook'

export function makeSource(patch: Partial<Source> = {}): Source {
  return {
    id: 'src1',
    notebookId: 'nb1',
    type: 'url',
    url: 'https://example.com/spec',
    title: 'Spec',
    markdown: 'Body',
    meta: {},
    fetchedAt: '2026-11-13T00:00:00.000Z',
    ...patch
  }
}

/** Mock model that returns `text` and records every call's options. */
export function mockModel(text: string) {
  return new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'end_turn' },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 10, text: 10, reasoning: 0 }
      },
      warnings: []
    }
  })
}

/** Flattens all text parts of the recorded prompt, in order. */
export function promptText(model: MockLanguageModelV4, call = 0) {
  const parts: string[] = []
  for (const message of model.doGenerateCalls[call]!.prompt) {
    if (typeof message.content === 'string') {
      parts.push(message.content)
      continue
    }
    for (const part of message.content) {
      if (part.type === 'text') parts.push(part.text)
    }
  }
  return parts.join('\n')
}
