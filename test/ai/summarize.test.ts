import { describe, expect, it } from 'vitest'
import { summarizeSource } from '../../server/ai/summarize'
import { makeSource, mockModel, promptText } from './helpers'

const answer = '## Key quotes\n1. "Users pay with Apple Pay"\n\n## Summary\n- Goal: Apple Pay checkout [1]'

describe('summarizeSource', () => {
  it('returns markdown with ## Summary first, then ## Key quotes (quotes are generated first for grounding)', async () => {
    const model = mockModel(`Some preamble\n\n${answer}\n`)
    const summary = await summarizeSource(makeSource(), { model })
    expect(summary).toBe('## Summary\n- Goal: Apple Pay checkout [1]\n\n## Key quotes\n1. "Users pay with Apple Pay"')
  })

  it('keeps the raw text when the model ignores the section format', async () => {
    const model = mockModel('  just a paragraph  ')
    expect(await summarizeSource(makeSource(), { model })).toBe('just a paragraph')
  })

  it('puts the source document before the instructions that ask for quotes then summary', async () => {
    const model = mockModel(answer)
    await summarizeSource(makeSource({ id: 'jira42', title: 'PROJ-42', markdown: 'Users pay with Apple Pay' }), { model })
    const prompt = promptText(model)

    const docAt = prompt.indexOf('<document index="1">')
    const queryAt = prompt.indexOf('<instructions>')
    expect(docAt).toBeGreaterThanOrEqual(0)
    expect(queryAt).toBeGreaterThan(prompt.indexOf('</document>'))
    expect(prompt).toContain('src:jira42 — PROJ-42')
    expect(prompt).toContain('Users pay with Apple Pay')
    expect(prompt.slice(queryAt)).toMatch(/verbatim quotes/i)
    expect(prompt.slice(queryAt)).toContain('## Summary')
    expect(prompt.slice(queryAt)).toContain('## Key quotes')
  })

  it('truncates long sources', async () => {
    const model = mockModel(answer)
    await summarizeSource(makeSource({ markdown: 'x'.repeat(100) }), { model, maxChars: 20 })
    expect(promptText(model)).toContain('[truncated]')
  })
})
