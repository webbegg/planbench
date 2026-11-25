import { describe, expect, it } from 'vitest'
import { findOpenQuestions, questionGap } from '../../server/ai/questions'
import { makeSource, mockModel, promptText } from './helpers'

const sources = [
  makeSource({ id: 'jira1', title: 'PROJ-1', type: 'jira', markdown: 'Pay with Apple Pay' }),
  makeSource({ id: 'gh2', title: 'acme/shop', type: 'github', markdown: 'Stripe only' })
]

function reply(questions: unknown[]) {
  return mockModel(JSON.stringify({ questions }))
}

describe('findOpenQuestions', () => {
  it('returns parsed questions and drops sourceIds that are not in the input', async () => {
    const model = reply([
      { question: 'Apple Pay or Stripe only?', why: 'PROJ-1 and the repo disagree', sourceIds: ['jira1', 'gh2', 'ghost'] },
      { question: 'What is the success metric?', why: 'No acceptance criteria', sourceIds: [] }
    ])
    const result = await findOpenQuestions({ notebookMarkdown: '# Checkout', sources }, { model })
    expect(result).toEqual([
      { question: 'Apple Pay or Stripe only?', why: 'PROJ-1 and the repo disagree', sourceIds: ['jira1', 'gh2'] },
      { question: 'What is the success metric?', why: 'No acceptance criteria', sourceIds: [] }
    ])
  })

  it('accepts "src:<id>" citations and dedupes them', async () => {
    const model = reply([{ question: 'Q?', why: 'W', sourceIds: ['src:jira1', 'jira1'] }])
    const [q] = await findOpenQuestions({ notebookMarkdown: '', sources }, { model })
    expect(q!.sourceIds).toEqual(['jira1'])
  })

  it('asks for JSON output and orders documents, notebook, then the query', async () => {
    const model = reply([])
    await findOpenQuestions({ notebookMarkdown: 'My notebook text [src:jira1]', sources }, { model })
    const call = model.doGenerateCalls[0]!
    expect(call.responseFormat?.type).toBe('json')

    const prompt = promptText(model)
    const doc2 = prompt.indexOf('<document index="2">\n<source>src:gh2')
    const notebook = prompt.indexOf('<notebook>\nMy notebook text [src:jira1]')
    const query = prompt.indexOf('<instructions>')
    expect(prompt.indexOf('<document index="1">\n<source>src:jira1')).toBeGreaterThanOrEqual(0)
    expect(doc2).toBeGreaterThan(0)
    expect(notebook).toBeGreaterThan(doc2)
    expect(query).toBeGreaterThan(notebook)
    const instructions = prompt.slice(query)
    expect(instructions).toMatch(/contradictions/i)
    expect(instructions).toMatch(/acceptance criteria/i)
    expect(instructions).toMatch(/already answer/i)
  })

  it('returns ticket fields and cleaned options, and lists existing tickets so they are not asked again', async () => {
    const model = reply([{
      question: 'Which wallets?', why: 'Scope', sourceIds: [], title: ' Wallets ', type: 'grilling', blocking: true, recommendation: 'Both',
      options: [{ label: 'Apple Pay', consequence: 'Only iOS' }, { label: 'Both', consequence: 'Android too' }, { label: 'both', consequence: 'dup' }], recommendedOption: 1
    }])
    const [q] = await findOpenQuestions({ notebookMarkdown: '', sources, existing: [{ title: 'Card limits', question: 'What is the max amount?' }] }, { model })
    expect(q).toMatchObject({ title: 'Wallets', blocking: true, options: [{ label: 'Apple Pay' }, { label: 'Both' }], recommendedOption: 1 })
    expect(promptText(model)).toContain('<existing_questions>\n- Card limits: What is the max amount?\n</existing_questions>')
    expect(questionGap(q!)).toMatchObject({ type: 'grilling', title: 'Wallets', question: 'Which wallets?', blocking: true, recommendedOption: 1 })
    // Older replies without ticket fields still make a ticket
    expect(questionGap({ question: 'A very long question that goes on and on about many many things?', why: 'w', sourceIds: [] }))
      .toMatchObject({ type: 'grilling', blocking: false, title: 'A very long question that goes on and on about…' })
  })

  it('truncates long sources', async () => {
    const model = reply([])
    await findOpenQuestions({ notebookMarkdown: '', sources: [makeSource({ markdown: 'z'.repeat(50) })] }, { model, maxChars: 10 })
    expect(promptText(model)).toContain('[truncated]')
  })

  it('keeps at most 12 questions', async () => {
    const many = Array.from({ length: 13 }, (_, i) => ({ question: `Q${i}`, why: 'W', sourceIds: [] }))
    const result = await findOpenQuestions({ notebookMarkdown: '', sources }, { model: reply(many) })
    expect(result.map(q => q.question)).toEqual(Array.from({ length: 12 }, (_, i) => `Q${i}`))
  })

  it('fails when the model output does not match the schema', async () => {
    const model = reply([{ question: 'Q?' }])
    await expect(findOpenQuestions({ notebookMarkdown: '', sources }, { model })).rejects.toThrow()
  })
})
