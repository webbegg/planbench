import { describe, expect, it, vi } from 'vitest'
import type { Notebook } from '../shared/types/notebook'
import type { RiskLevel, StageKey, StageRecord } from '../shared/types/stages'
import type { StageChatMessage } from '../shared/types/stage-chat'
import type { PlanIssue } from '../shared/types/issue'
import { computeStageStates, STAGE_INFO } from '../shared/utils/stages'
import { EDIT_FORMAT_EXAMPLE } from '../shared/utils/stage-edits'
import { buildStageChatContext, runStageChat, toModelMessages } from '../server/ai/stage-chat'
import { makeSource, mockModel } from './ai/helpers'

const notebook: Notebook = {
  id: 'nb1',
  title: 'Checkout',
  slug: 'checkout',
  createdAt: '2026-11-13T00:00:00.000Z',
  updatedAt: '2026-11-13T00:00:00.000Z',
  docMarkdown: 'BRIEF-TEXT: add Apple Pay'
}

/** Records for the given stages; `approved` ones carry a matching approval bound to the previous approvals. */
function records(risk: RiskLevel, texts: Partial<Record<StageKey, string>>, approved: StageKey[]) {
  const out: Partial<Record<StageKey, StageRecord>> = {}
  const binding: Partial<Record<StageKey, string>> = {}
  for (const key of Object.keys(texts) as StageKey[]) {
    const fingerprint = `fp-${key}`
    out[key] = {
      key,
      docMarkdown: texts[key]!,
      fingerprint,
      updatedAt: '2026-11-13T00:00:00.000Z',
      ...(approved.includes(key) && { approval: { fingerprint, upstream: { ...binding }, approvedAt: '2026-11-13T00:00:00.000Z' } })
    }
    if (approved.includes(key)) binding[key] = fingerprint
  }
  return { risk, states: computeStageStates(risk, out) }
}

const normal = records('normal', {
  research: 'RESEARCH-TEXT',
  spec: 'SPEC-TEXT current draft',
  design: 'DESIGN-TEXT-LATER',
  plan: 'PLAN-TEXT-LATER'
}, ['research'])

describe('buildStageChatContext', () => {
  it('includes the brief, approved upstream stages, current stage, sources and selection', () => {
    const { system, chips } = buildStageChatContext({
      notebook,
      stage: 'spec',
      ...normal,
      sources: [makeSource({ id: 'abc', markdown: 'SOURCE-BODY' })],
      selection: 'SELECTED-LINE'
    })
    expect(system).toContain('BRIEF-TEXT: add Apple Pay')
    expect(system).toContain('RESEARCH-TEXT')
    expect(system).toContain('SPEC-TEXT current draft')
    expect(system).toContain('src:abc')
    expect(system).toContain('SOURCE-BODY')
    expect(system).toContain('SELECTED-LINE')
    expect(chips.map(c => [c.kind, c.label, c.included])).toEqual([
      ['brief', 'Brief', true],
      ['upstream', 'Research', true],
      ['stage', 'Specification', true],
      ['sources', '1 sources', true],
      ['selection', 'Selection', true],
      ['downstream', 'Technical design', false],
      ['downstream', 'Implementation plan', false]
    ])
    expect(chips.find(c => c.kind === 'upstream')).toMatchObject({ note: 'approved', tokens: Math.ceil('RESEARCH-TEXT'.length / 4) })
    expect(chips.find(c => c.kind === 'stage')).toMatchObject({ note: 'current draft' })
  })

  it('never puts later stages in the prompt and marks their chips withheld', () => {
    const { system, chips } = buildStageChatContext({ notebook, stage: 'spec', ...normal, sources: [] })
    expect(system).not.toContain('DESIGN-TEXT-LATER')
    expect(system).not.toContain('PLAN-TEXT-LATER')
    const later = chips.filter(c => c.kind === 'downstream')
    expect(later).toHaveLength(2)
    for (const chip of later) {
      expect(chip).toMatchObject({ included: false, tokens: 0, note: 'Later stages are withheld from this stage' })
    }
  })

  it('omits the sources and selection chips when there are none', () => {
    const { chips } = buildStageChatContext({ notebook, stage: 'research', ...normal, sources: [] })
    expect(chips.map(c => c.kind)).toEqual(['brief', 'stage', 'downstream', 'downstream', 'downstream'])
  })

  it('has no upstream or downstream chips for a quick (low risk) plan', () => {
    const quick = records('low', { quick: 'QUICK-TEXT' }, [])
    const { system, chips } = buildStageChatContext({ notebook, stage: 'quick', ...quick, sources: [] })
    expect(chips.map(c => c.kind)).toEqual(['brief', 'stage'])
    expect(system).toContain('QUICK-TEXT')
  })

  it('truncates long sources to the per-source budget', () => {
    const { system } = buildStageChatContext({
      notebook,
      stage: 'spec',
      ...normal,
      sources: [makeSource({ markdown: 'x'.repeat(30_000) })]
    })
    expect(system).toContain('[truncated]')
  })
})

describe('repository', () => {
  const repo = { name: 'shop', files: [{ path: 'AGENTS.md', text: 'GUIDE-TEXT: use pnpm' }], canRead: true }

  it('adds the repo guides and a repo chip, and teaches read-only lookups', () => {
    const { system, chips } = buildStageChatContext({ notebook, stage: 'spec', ...normal, sources: [], repo })
    expect(system).toContain('<repository name="shop">')
    expect(system).toContain('GUIDE-TEXT: use pnpm')
    expect(system.indexOf('<repository')).toBeLessThan(system.indexOf('<rules>'))
    expect(system).toMatch(/Read, Grep and Glob/)
    expect(chips.find(c => c.kind === 'repo')).toMatchObject({ label: 'shop', included: true, note: expect.stringMatching(/read-only/) })
  })

  it('still withholds later stages', () => {
    const { system, chips } = buildStageChatContext({ notebook, stage: 'spec', ...normal, sources: [], repo })
    expect(system).not.toContain('DESIGN-TEXT-LATER')
    expect(system).not.toContain('PLAN-TEXT-LATER')
    expect(chips.filter(c => c.kind === 'downstream').every(c => !c.included)).toBe(true)
  })

  it('without reads, sends only the guides and says so', () => {
    const { system, chips } = buildStageChatContext({ notebook, stage: 'spec', ...normal, sources: [], repo: { ...repo, canRead: false } })
    expect(system).toContain('GUIDE-TEXT')
    expect(system).not.toMatch(/Read, Grep and Glob/)
    expect(chips.find(c => c.kind === 'repo')?.note).toMatch(/guides only/i)
  })
})

describe('grilling', () => {
  const issue = (n: number, patch: Partial<PlanIssue> = {}): PlanIssue => ({
    file: `issues/0${n}-q${n}.md`, number: n, title: `Q${n}`, type: 'grilling', status: 'open', source: 'triage',
    question: `QUESTION-${n}?`, why: `WHY-${n}`, recommendation: `RECOMMEND-${n}`, blocking: false, answered: false, commented: false, ...patch
  })
  const issues = [
    issue(1),
    issue(2, { blocking: true }),
    issue(3, { status: 'resolved', answered: true, answer: 'DONE-3' }),
    issue(4, { type: 'task' })
  ]

  it('gives the first stage the open questions, blocking first, and teaches the answer format', () => {
    const { system, chips } = buildStageChatContext({ notebook, stage: 'research', ...normal, sources: [], issues })
    const open = system.slice(system.indexOf('<open_questions>'), system.indexOf('</open_questions>'))
    expect(open.indexOf('QUESTION-2?')).toBeGreaterThan(-1)
    expect(open.indexOf('QUESTION-2?')).toBeLessThan(open.indexOf('QUESTION-1?'))
    expect(open).toContain('issues/02-q2.md')
    expect(open).toContain('RECOMMEND-1')
    expect(open).toContain('WHY-1')
    expect(open).not.toContain('QUESTION-3?')
    expect(open).not.toContain('QUESTION-4?')
    expect(system).toContain('<answer issue="issues/NN-slug.md">')
    expect(system).toMatch(/one question at a time/i)
    expect(chips.find(c => c.kind === 'questions')).toMatchObject({ label: '2 open questions', included: true })
  })

  it('shows a question\'s options by letter with the recommended one, and skips deferred questions', () => {
    const withOptions = [
      issue(1, { options: [{ key: 'A', label: 'Apple', consequence: 'iOS only' }, { key: 'B', label: 'Both' }], recommended: 'B' }),
      issue(2, { status: 'deferred', assumption: 'x' })
    ]
    const { system } = buildStageChatContext({ notebook, stage: 'research', ...normal, sources: [], issues: withOptions })
    const open = system.slice(system.indexOf('<open_questions>'), system.indexOf('</open_questions>'))
    expect(open).toContain('Options:\nA. Apple — iOS only\nB. Both (recommended)')
    expect(open).not.toContain('QUESTION-2?')
    expect(system).toMatch(/options by letter/i)
  })

  it('applies to quick plans too, and not to later stages or when nothing is open', () => {
    const quick = records('low', { quick: 'QUICK-TEXT' }, [])
    expect(buildStageChatContext({ notebook, stage: 'quick', ...quick, sources: [], issues }).system).toContain('<open_questions>')
    expect(buildStageChatContext({ notebook, stage: 'spec', ...normal, sources: [], issues }).system).not.toContain('<open_questions>')
    const none = buildStageChatContext({ notebook, stage: 'research', ...normal, sources: [], issues: [issues[2]!] })
    expect(none.system).not.toContain('<open_questions>')
    expect(none.chips.some(c => c.kind === 'questions')).toBe(false)
  })
})

describe('stage chat system prompt', () => {
  const { system } = buildStageChatContext({ notebook, stage: 'spec', ...normal, sources: [] })

  it('names the stage and its question', () => {
    expect(system).toContain('Specification')
    expect(system).toContain(STAGE_INFO.spec.question)
  })

  it('teaches the exact edit format and the find rules', () => {
    expect(system).toContain(EDIT_FORMAT_EXAMPLE)
    expect(system).toMatch(/exact, unique, contiguous/)
    expect(system).toMatch(/empty `find` appends/)
  })

  it('keeps ids stable, marks assumptions, cites sources and respects stage boundaries', () => {
    expect(system).toContain('INV-/REQ-/AC-/D-/T-')
    expect(system).toContain('[ASSUMPTION]')
    expect(system).toContain('[src:<id>]')
    expect(system).toMatch(/architecture/)
  })

  it('puts the documents before the rules', () => {
    expect(system.indexOf('<current_stage_document>')).toBeLessThan(system.indexOf('<rules>'))
    expect(system.indexOf('<brief>')).toBeLessThan(system.indexOf('<current_stage_document>'))
  })
})

describe('toModelMessages', () => {
  const history = (n: number): StageChatMessage[] => Array.from({ length: n }, (_, i) => ({
    id: String(i),
    role: i % 2 ? 'assistant' : 'user',
    content: `m${i}`,
    at: '2026-11-13T00:00:00.000Z'
  }))

  it('keeps the last 20 history messages and appends the user message', () => {
    const messages = toModelMessages(history(30), 'hello')
    expect(messages).toHaveLength(21)
    expect(messages[0]).toEqual({ role: 'user', content: 'm10' })
    expect(messages.at(-1)).toEqual({ role: 'user', content: 'hello' })
  })

  it('prepends the selection as a quoted block', () => {
    const messages = toModelMessages([], 'tighten this', 'line one\nline two')
    expect(messages).toEqual([{ role: 'user', content: '> line one\n> line two\n\ntighten this' }])
  })
})

describe('runStageChat', () => {
  it('returns the reply as a text stream and reports the full text (non-streaming)', async () => {
    const model = mockModel('Sure. <edit><find>a</find><replace>b</replace></edit>')
    const onFinish = vi.fn()
    const response = await runStageChat({
      model,
      streaming: false,
      system: 'SYSTEM-PROMPT',
      messages: [{ role: 'user', content: 'hi' }],
      onFinish
    })
    expect(await response.text()).toBe('Sure. <edit><find>a</find><replace>b</replace></edit>')
    expect(onFinish).toHaveBeenCalledWith('Sure. <edit><find>a</find><replace>b</replace></edit>')
    expect(JSON.stringify(model.doGenerateCalls[0]!.prompt)).toContain('SYSTEM-PROMPT')
  })
})
