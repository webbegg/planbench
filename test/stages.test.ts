import { describe, expect, it } from 'vitest'
import type { StageKey, StageRecord } from '../shared/types/stages'
import { afterApproval, computeStageStates, draftPrompt, stagesFor, upstreamOf } from '../shared/utils/stages'

const rec = (key: StageKey, fingerprint: string, approval?: StageRecord['approval']): StageRecord => ({
  key,
  docMarkdown: `# ${key} ${fingerprint}`,
  fingerprint,
  updatedAt: '2026-11-25T00:00:00.000Z',
  ...(approval && { approval })
})
const approved = (fingerprint: string, upstream: Partial<Record<StageKey, string>> = {}) =>
  ({ fingerprint, upstream, approvedAt: '2026-11-25T00:00:00.000Z' })

const byKey = (states: ReturnType<typeof computeStageStates>) => Object.fromEntries(states.map(s => [s.key, s]))

describe('stagesFor', () => {
  it('runs the full pipeline in pipeline order for normal and high risk', () => {
    expect(stagesFor('normal')).toEqual(['research', 'spec', 'design', 'plan'])
    expect(stagesFor('high')).toEqual(['research', 'spec', 'design', 'plan'])
  })

  it('compresses low risk into one quick stage', () => {
    expect(stagesFor('low')).toEqual(['quick'])
  })

  it('lists the stages a stage may depend on', () => {
    expect(upstreamOf('design', 'normal')).toEqual(['research', 'spec'])
    expect(upstreamOf('research', 'normal')).toEqual([])
    expect(upstreamOf('quick', 'low')).toEqual([])
  })
})

describe('afterApproval (the AI drafts the next stage)', () => {
  it('opens the next stage and drafts it when it is still empty', () => {
    const states = computeStageStates('normal', { research: rec('research', 'r1', approved('r1')) })
    expect(afterApproval(states, 'research')).toEqual({ next: 'spec', draft: true })
  })

  it('opens the next stage without drafting when it already has content', () => {
    const states = computeStageStates('normal', { research: rec('research', 'r1', approved('r1')), spec: rec('spec', 's1') })
    expect(afterApproval(states, 'research')).toEqual({ next: 'spec', draft: false })
  })

  it('does nothing when the approval did not take, or after the last stage', () => {
    expect(afterApproval(computeStageStates('normal', { research: rec('research', 'r1') }), 'research')).toBeUndefined()
    expect(afterApproval(computeStageStates('low', { quick: rec('quick', 'q1', approved('q1')) }), 'quick')).toBeUndefined()
  })

  it('asks for a full draft grounded in everything before it, with questions instead of guesses', () => {
    const prompt = draftPrompt('spec')
    expect(prompt).toMatch(/Specification/)
    expect(prompt).toMatch(/Brief/)
    expect(prompt).toMatch(/approved/i)
    expect(prompt).toMatch(/repository/i)
    expect(prompt).toMatch(/question/i)
  })
})

describe('computeStageStates', () => {
  it('reports empty stages and locks everything behind the first unapproved one', () => {
    const s = byKey(computeStageStates('normal', {}))
    expect(s.research).toMatchObject({ status: 'empty', locked: false })
    expect(s.spec).toMatchObject({ status: 'empty', locked: true, blockedBy: 'research' })
    expect(s.plan).toMatchObject({ locked: true, blockedBy: 'research' })
  })

  it('treats a stage with only whitespace as empty', () => {
    const s = byKey(computeStageStates('normal', { research: { ...rec('research', 'a'), docMarkdown: '  \n' } }))
    expect(s.research!.status).toBe('empty')
  })

  it('approves a stage whose fingerprint and upstream bindings match and unlocks the next one', () => {
    const s = byKey(computeStageStates('normal', {
      research: rec('research', 'r1', approved('r1')),
      spec: rec('spec', 's1', approved('s1', { research: 'r1' })),
      design: rec('design', 'd1')
    }))
    expect(s.research!.status).toBe('approved')
    expect(s.spec).toMatchObject({ status: 'approved', locked: false })
    expect(s.design).toMatchObject({ status: 'draft', locked: false })
    expect(s.plan).toMatchObject({ status: 'empty', locked: true, blockedBy: 'design' })
  })

  it('marks an approval obsolete when the stage content changed after approval', () => {
    const s = byKey(computeStageStates('normal', { research: rec('research', 'r2', approved('r1')) }))
    expect(s.research!.status).toBe('changed')
    expect(s.spec!.locked).toBe(true)
  })

  it('invalidates every downstream approval when an upstream stage changes', () => {
    const s = byKey(computeStageStates('normal', {
      research: rec('research', 'r2', approved('r1')),
      spec: rec('spec', 's1', approved('s1', { research: 'r1' })),
      design: rec('design', 'd1', approved('d1', { research: 'r1', spec: 's1' }))
    }))
    expect(s.spec).toMatchObject({ status: 'stale', locked: true, blockedBy: 'research' })
    expect(s.design).toMatchObject({ status: 'stale', locked: true, blockedBy: 'research' })
  })

  it('keeps a downstream approval stale after the upstream is re-approved at a new version', () => {
    const s = byKey(computeStageStates('normal', {
      research: rec('research', 'r2', approved('r2')),
      spec: rec('spec', 's1', approved('s1', { research: 'r1' })),
      design: rec('design', 'd1', approved('d1', { research: 'r1', spec: 's1' }))
    }))
    expect(s.spec).toMatchObject({ status: 'stale', locked: false })
    expect(s.design).toMatchObject({ status: 'stale', locked: true, blockedBy: 'spec' })
  })

  it('rejects an approval whose upstream binding names extra or missing stages', () => {
    const s = byKey(computeStageStates('normal', {
      research: rec('research', 'r1', approved('r1', { spec: 'x' })),
      spec: rec('spec', 's1', approved('s1', {}))
    }))
    expect(s.research!.status).toBe('stale')
    expect(s.spec!.locked).toBe(true)
  })

  it('evaluates the quick stage on its own for low risk', () => {
    const states = computeStageStates('low', { quick: rec('quick', 'q1', approved('q1')), research: rec('research', 'r1') })
    expect(states.map(s => [s.key, s.status, s.locked])).toEqual([['quick', 'approved', false]])
  })
})
