import { describe, expect, it } from 'vitest'
import { parseIssue, planTriageIssues, renderGapIssue } from '../../server/scratch/issues'
import type { TriageGap } from '../../shared/types/triage'

const gap = (patch: Partial<TriageGap> = {}): TriageGap => ({
  type: 'grilling', title: 'Card limits', question: 'What is the max amount?', why: 'Changes validation', blocking: true, recommendation: '1000 EUR', ...patch
})

describe('renderGapIssue', () => {
  it('writes a wayfinder ticket: header lines, Question, why and a recommended answer', () => {
    const { file, text } = renderGapIssue(gap(), 3)
    expect(file).toBe('issues/03-card-limits.md')
    expect(text).toBe([
      '# Card limits', '',
      'Type: grilling',
      'Status: open',
      'Blocked by:',
      'Blocking: yes',
      'Source: triage',
      'Map: [map](../map.md)', '',
      '## Question', '',
      'What is the max amount?', '',
      'Why it matters: Changes validation', '',
      'Recommended answer: 1000 EUR', ''
    ].join('\n'))
  })

  it('round-trips through parseIssue', () => {
    const { file, text } = renderGapIssue(gap({ type: 'research', blocking: false, recommendation: undefined }), 12)
    expect(parseIssue(file, text)).toMatchObject({
      file: 'issues/12-card-limits.md', number: 12, title: 'Card limits', type: 'research', status: 'open',
      source: 'triage', question: 'What is the max amount?', answered: false, commented: false
    })
  })
})

describe('parseIssue', () => {
  it('reads tickets written by the skills', () => {
    const text = '# Flags\n\nType: research\nStatus: resolved\nBlocked by:\n\n## Question\n\nWhich flags?\n\n## Answer\n\n- `--model`\n'
    expect(parseIssue('issues/01-flags.md', text)).toMatchObject({ number: 1, status: 'resolved', answered: true, source: undefined })
  })
})

describe('planTriageIssues', () => {
  const existing = (file: string, patch: string) => parseIssue(file, renderGapIssue(gap({ title: file }), Number(file.slice(7, 9))).text + patch)

  it('replaces untouched triage tickets, keeps answered, commented and skill-made ones', () => {
    const untouched = existing('issues/01-a.md', '')
    const answered = { ...existing('issues/02-b.md', '\n## Answer\n\nyes\n'), question: 'Who signs off?' }
    const commented = existing('issues/03-c.md', '\n## Comments\n\n- me: hmm\n')
    const skill = parseIssue('issues/04-d.md', '# D\n\nType: grilling\n\n## Question\n\nQ?\n')
    const plan = planTriageIssues([untouched, answered, commented, skill], [gap({ title: 'New one', question: 'Brand new?' })])
    expect(plan.remove).toEqual(['issues/01-a.md'])
    expect(plan.create.map(c => c.file)).toEqual(['issues/05-new-one.md'])
    expect(plan.issueFor).toEqual(['issues/05-new-one.md'])
  })

  it('links a gap to a kept ticket with the same question instead of duplicating it', () => {
    const kept = { ...existing('issues/01-a.md', '\n## Answer\n\n1000\n') }
    const plan = planTriageIssues([kept], [gap({ question: '  what is the MAX amount?' }), gap({ title: 'Other', question: 'Other?' })])
    expect(plan.create.map(c => c.file)).toEqual(['issues/02-other.md'])
    expect(plan.issueFor).toEqual(['issues/01-a.md', 'issues/02-other.md'])
  })

  it('numbers from 01 when there are no tickets', () => {
    expect(planTriageIssues([], [gap()]).create[0]!.file).toBe('issues/01-card-limits.md')
  })
})
