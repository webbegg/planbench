import { describe, expect, it } from 'vitest'
import { aiConfigProblem } from '../../server/ai/config'

describe('aiConfigProblem', () => {
  it('explains a missing ANTHROPIC_API_KEY', () => {
    expect(aiConfigProblem({})).toBe('AI is not configured: set ANTHROPIC_API_KEY in the server environment and restart.')
    expect(aiConfigProblem({ ANTHROPIC_API_KEY: '' })).toMatch(/ANTHROPIC_API_KEY/)
  })

  it('is undefined when the key is set', () => {
    expect(aiConfigProblem({ ANTHROPIC_API_KEY: 'sk-test' })).toBeUndefined()
  })
})
