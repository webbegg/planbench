import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'

export type AgentEventKind = 'status' | 'text' | 'tool' | 'denied' | 'result' | 'error'

/** One line of an agent run's log (triage), as polled by the UI. */
export interface AgentEvent {
  at: string
  kind: AgentEventKind
  text: string
}

/** The SDK's `query()` (injected so tests can run without an API key). */
export type QueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>, options?: Options }) => AsyncIterable<SDKMessage>
