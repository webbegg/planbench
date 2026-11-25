import { describe, expect, it } from 'vitest'
import { resolveAiAuth } from '../../server/ai/auth'

const KEY = { ANTHROPIC_API_KEY: 'sk-test' }

describe('resolveAiAuth', () => {
  it('auto uses the API key when ANTHROPIC_API_KEY is set', () => {
    expect(resolveAiAuth({ env: KEY, mode: 'auto' })).toEqual({ auth: 'api-key', completions: true })
    expect(resolveAiAuth({ env: KEY })).toEqual({ auth: 'api-key', completions: true })
  })

  it('auto is off without a key and explains how to configure AI', () => {
    for (const env of [{}, { ANTHROPIC_API_KEY: '' }]) {
      const status = resolveAiAuth({ env, mode: 'auto' })
      expect(status.auth).toBe('none')
      expect(status.completions).toBe(false)
      expect(status.reason).toMatch(/^AI is not configured: set ANTHROPIC_API_KEY in the server environment and restart\./)
      expect(status.reason).toMatch(/NUXT_AI_AUTH=claude-code/)
    }
  })

  it('auto never falls back to the Claude Code login (opt-in only)', () => {
    expect(resolveAiAuth({ env: {}, mode: '' }).auth).toBe('none')
    expect(resolveAiAuth({ env: {} }).auth).toBe('none')
  })

  it('api-key mode requires the key', () => {
    expect(resolveAiAuth({ env: KEY, mode: 'api-key' })).toEqual({ auth: 'api-key', completions: true })
    expect(resolveAiAuth({ env: {}, mode: 'api-key' })).toMatchObject({ auth: 'none', completions: false, reason: expect.stringMatching(/ANTHROPIC_API_KEY/) })
  })

  it('claude-code mode is explicit and has no inline completions', () => {
    expect(resolveAiAuth({ env: {}, mode: 'claude-code' })).toEqual({ auth: 'claude-code', completions: false })
    expect(resolveAiAuth({ env: KEY, mode: 'claude-code', allowedHosts: '' })).toEqual({ auth: 'claude-code', completions: false })
    expect(resolveAiAuth({ env: {}, mode: 'claude-code', allowedHosts: ' , ' }).auth).toBe('claude-code')
  })

  it('refuses claude-code when the app is exposed beyond loopback', () => {
    for (const allowedHosts of ['notes.example.com', ['notes.example.com']]) {
      const status = resolveAiAuth({ env: KEY, mode: 'claude-code', allowedHosts })
      expect(status.auth).toBe('none')
      expect(status.completions).toBe(false)
      expect(status.reason).toMatch(/personal/i)
      expect(status.reason).toMatch(/NUXT_ALLOWED_HOSTS/)
    }
  })

  it('none turns AI off even with a key', () => {
    expect(resolveAiAuth({ env: KEY, mode: 'none' })).toMatchObject({ auth: 'none', completions: false, reason: expect.stringMatching(/NUXT_AI_AUTH=none/) })
  })

  it('rejects unknown modes', () => {
    const status = resolveAiAuth({ env: KEY, mode: 'oauth' })
    expect(status.auth).toBe('none')
    expect(status.reason).toBe('Unknown NUXT_AI_AUTH value "oauth": use auto, api-key, claude-code or none.')
  })
})
