/**
 * How the server authenticates its AI calls.
 * - `api-key`: ANTHROPIC_API_KEY (AI SDK + Claude Agent SDK). Everything works, including inline completions.
 * - `claude-code`: the unmodified Claude Code binary signs in with its own local login (personal use only).
 *   The app never reads, stores or forwards that login. Summaries, questions and "Build intent" only.
 * - `none`: AI routes answer 503 with `reason`.
 */
export type AiAuth = 'api-key' | 'claude-code' | 'none'

export interface AiAuthStatus {
  auth: AiAuth
  /** Why AI is off (only when `auth` is `none`). */
  reason?: string
  /** Inline editor completions (streaming) need the API key. */
  completions: boolean
}

export interface ResolveAiAuthInput {
  env: Record<string, string | undefined>
  /** `NUXT_AI_AUTH`: `auto` (default), `api-key`, `claude-code` or `none`. */
  mode?: string
  /** `NUXT_ALLOWED_HOSTS` (comma-separated) or its parsed list. */
  allowedHosts?: string | string[]
}

export const MISSING_API_KEY_MESSAGE = 'AI is not configured: set ANTHROPIC_API_KEY in the server environment and restart.'
const CLAUDE_CODE_HINT = 'For personal use on this machine you can instead set NUXT_AI_AUTH=claude-code to use your local Claude Code login.'
export const CLAUDE_CODE_EXPOSED_MESSAGE = 'The Claude Code login is for personal use on this machine only, so it is disabled while NUXT_ALLOWED_HOSTS exposes the app beyond loopback. Set ANTHROPIC_API_KEY with NUXT_AI_AUTH=api-key instead.'
export const AI_OFF_MESSAGE = 'AI is turned off (NUXT_AI_AUTH=none).'

function hosts(allowedHosts: string | string[] | undefined) {
  const list = Array.isArray(allowedHosts) ? allowedHosts : (allowedHosts ?? '').split(',')
  return list.map(host => host.trim()).filter(Boolean)
}

const off = (reason: string): AiAuthStatus => ({ auth: 'none', reason, completions: false })

/** Resolves the AI auth mode. `claude-code` is opt-in only: `auto` never falls back to it. */
export function resolveAiAuth({ env, mode, allowedHosts }: ResolveAiAuthInput): AiAuthStatus {
  const hasKey = Boolean(env.ANTHROPIC_API_KEY)
  switch (mode?.trim() || 'auto') {
    case 'auto':
      return hasKey ? { auth: 'api-key', completions: true } : off(`${MISSING_API_KEY_MESSAGE} ${CLAUDE_CODE_HINT}`)
    case 'api-key':
      return hasKey ? { auth: 'api-key', completions: true } : off(MISSING_API_KEY_MESSAGE)
    case 'claude-code':
      return hosts(allowedHosts).length ? off(CLAUDE_CODE_EXPOSED_MESSAGE) : { auth: 'claude-code', completions: false }
    case 'none':
      return off(AI_OFF_MESSAGE)
    default:
      return off(`Unknown NUXT_AI_AUTH value "${mode}": use auto, api-key, claude-code or none.`)
  }
}
