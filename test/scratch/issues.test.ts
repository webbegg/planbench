import { describe, expect, it } from 'vitest'
import { addDecision, deferIssueText, parseIssue, planTriageIssues, renderGapIssue, resolveIssueText } from '../../server/scratch/issues'
import { deferredQuestions, openQuestions, optionAnswer, questionCardKey } from '../../shared/types/issue'
import type { TriageGap } from '../../shared/types/triage'

const gap = (patch: Partial<TriageGap> = {}): TriageGap => ({
  type: 'grilling', title: 'Card limits', question: 'What is the max amount?', why: 'Changes validation', blocking: true, recommendation: '1000 EUR', ...patch
})

describe('renderGapIssue', () => {
  it('writes a wayfinder ticket: header lines, Question, why and a recommended answer', () => {
    const { file, text } = renderGapIssue(gap(), 3)
    expect(file).toBe('issues/03-card-limits.md')
    expect(text.split('\n')).toEqual([
      '# Card limits', '',
      'Type: grilling',
      'Status: open',
      'Blocked by:',
      'Blocking: yes',
      'Source: triage',
      expect.stringMatching(/^Generated: [0-9a-f]{16}$/) as unknown as string,
      'Map: [map](../map.md)', '',
      '## Question', '',
      'What is the max amount?', '',
      'Why it matters: Changes validation', '',
      'Recommended answer: 1000 EUR', ''
    ])
  })

  it('round-trips through parseIssue', () => {
    const { file, text } = renderGapIssue(gap({ type: 'research', blocking: false, recommendation: undefined }), 12)
    expect(parseIssue(file, text)).toMatchObject({
      file: 'issues/12-card-limits.md', number: 12, title: 'Card limits', type: 'research', status: 'open',
      source: 'triage', question: 'What is the max amount?', answered: false, commented: false
    })
  })
})

describe('options (decision cards)', () => {
  const withOptions = gap({
    options: [
      { label: '1000 EUR', consequence: 'Matches the bank\'s default; no extra approval' },
      { label: 'No limit', consequence: 'Simpler, but fraud checks must cover large payments' }
    ],
    recommendedOption: 0
  })

  it('renders an Options section and a Recommended: A header, and parses them back', () => {
    const { file, text } = renderGapIssue(withOptions, 2)
    expect(text).toContain('Recommended: A\n')
    expect(text).toContain('## Options\n\n- A. 1000 EUR — Matches the bank\'s default; no extra approval\n- B. No limit — Simpler, but fraud checks must cover large payments\n')
    const issue = parseIssue(file, text)
    expect(issue.options).toEqual([
      { key: 'A', label: '1000 EUR', consequence: 'Matches the bank\'s default; no extra approval' },
      { key: 'B', label: 'No limit', consequence: 'Simpler, but fraud checks must cover large payments' }
    ])
    expect(issue.recommended).toBe('A')
    expect(issue.pristine).toBe(true)
  })

  it('ignores a Recommended key that names no option, and tickets without options parse as before', () => {
    const { file, text } = renderGapIssue(gap(), 1)
    expect(parseIssue(file, text).options).toBeUndefined()
    expect(parseIssue(file, text.replace('Source: triage', 'Recommended: C\nSource: triage')).recommended).toBeUndefined()
  })

  it('keeps a label that contains a dash whole', () => {
    const { file, text } = renderGapIssue(gap({ options: [{ label: 'Yes — with limits', consequence: 'X' }, { label: 'No', consequence: 'Y' }] }), 1)
    expect(parseIssue(file, text).options![0]).toEqual({ key: 'A', label: 'Yes - with limits', consequence: 'X' })
  })

  it('a card\'s key changes when its question or options change, so no stale pick survives (verify B2)', () => {
    const issue = parseIssue('issues/02-p.md', renderGapIssue(gap({ options: [{ label: 'Monthly', consequence: 'm' }, { label: 'Annual', consequence: 'a' }] }), 2).text)
    const swapped = parseIssue('issues/02-p.md', renderGapIssue(gap({ options: [{ label: 'Annual', consequence: 'a' }, { label: 'Monthly', consequence: 'm' }] }), 2).text)
    expect(questionCardKey(issue)).toBe(questionCardKey({ ...issue }))
    expect(questionCardKey(issue)).not.toBe(questionCardKey(swapped))
    expect(questionCardKey(issue)).not.toBe(questionCardKey({ ...issue, question: 'Other?' }))
  })

  it('optionAnswer is the label and its consequence', () => {
    expect(optionAnswer({ key: 'B', label: 'No limit', consequence: 'Simpler' })).toBe('No limit — Simpler')
  })
})

describe('decide later', () => {
  it('deferIssueText sets Status: deferred and Assumption:, keeping the rest', () => {
    const { file, text } = renderGapIssue(gap({ blocking: false }), 4)
    const deferred = deferIssueText(text, '1000 EUR')
    expect(deferred).toContain('Status: deferred\n')
    expect(deferred).toContain('Assumption: 1000 EUR\n')
    expect(deferred).toContain('## Question')
    const issue = parseIssue(file, deferred)
    expect(issue).toMatchObject({ status: 'deferred', assumption: '1000 EUR', answered: false })
    // Workflow fields don't count as a person editing the ticket
    expect(issue.pristine).toBe(true)
  })

  it('deferred tickets leave the grilling queue and are listed apart', () => {
    const open = parseIssue('issues/01-a.md', renderGapIssue(gap({ blocking: false }), 1).text)
    const later = parseIssue('issues/02-b.md', deferIssueText(renderGapIssue(gap({ blocking: false, question: 'Other?' }), 2).text, 'x'))
    expect(openQuestions([open, later]).map(i => i.file)).toEqual(['issues/01-a.md'])
    expect(deferredQuestions([open, later]).map(i => i.file)).toEqual(['issues/02-b.md'])
  })
})

describe('grilling fields', () => {
  it('parseIssue reads blocking, why, the recommendation and the answer', () => {
    const { file, text } = renderGapIssue(gap(), 1)
    expect(parseIssue(file, text)).toMatchObject({ blocking: true, why: 'Changes validation', recommendation: '1000 EUR', answered: false })
    expect(parseIssue(file, text)).not.toHaveProperty('answer')
    const resolved = resolveIssueText(text, 'Up to 500 EUR.')
    expect(parseIssue(file, resolved)).toMatchObject({ status: 'resolved', answered: true, answer: 'Up to 500 EUR.' })
  })

  it('resolveIssueText sets Status: resolved and writes ## Answer before ## Comments, keeping other lines', () => {
    const text = '# Flags\n\nType: grilling\nStatus: claimed\nOwner: ana\n\n## Question\n\nWhich flags?\n\n## Comments\n\n- ana: ask ops\n'
    expect(resolveIssueText(text, 'Only `--model`.')).toBe(
      '# Flags\n\nType: grilling\nStatus: resolved\nOwner: ana\n\n## Question\n\nWhich flags?\n\n## Answer\n\nOnly `--model`.\n\n## Comments\n\n- ana: ask ops\n'
    )
  })

  it('resolveIssueText replaces an earlier answer', () => {
    const once = resolveIssueText(renderGapIssue(gap(), 1).text, 'A')
    const twice = resolveIssueText(once, 'B')
    expect(twice).toContain('## Answer\n\nB\n')
    expect(twice).not.toContain('\nA\n')
    expect(twice.match(/## Answer/g)).toHaveLength(1)
  })

  it('addDecision appends one linked line per ticket, replacing that ticket\'s earlier line', () => {
    const body = '## Destination\n\nPay.\n\n## Decisions so far\n\n<!-- one line per resolved ticket -->\n\n## Not yet specified\n\n- fog\n'
    const issue = { file: 'issues/01-limits.md', title: 'Limits' }
    const once = addDecision(body, issue, 'Up to\n500 EUR.')
    expect(once).toBe('## Destination\n\nPay.\n\n## Decisions so far\n\n<!-- one line per resolved ticket -->\n\n- [Limits](issues/01-limits.md): Up to 500 EUR.\n\n## Not yet specified\n\n- fog\n')
    const twice = addDecision(addDecision(once, { file: 'issues/02-owner.md', title: 'Owner' }, 'Ops'), issue, '900 EUR')
    expect(twice).toContain('- [Limits](issues/01-limits.md): 900 EUR\n- [Owner](issues/02-owner.md): Ops\n')
    expect(twice).not.toContain('500 EUR')
  })

  it('addDecision creates the section when the map has none and caps the gist', () => {
    const out = addDecision('## Destination\n\nPay.\n', { file: 'issues/01-a.md', title: 'A' }, 'x'.repeat(400))
    expect(out).toMatch(/## Decisions so far\n\n- \[A\]\(issues\/01-a\.md\): x{200}…\n$/)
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

  it('keeps an open triage ticket a person edited (B1)', () => {
    const { file, text } = renderGapIssue(gap(), 1)
    const edited = parseIssue(file, text.replace('What is the max amount?', 'What is the max amount per day?'))
    const noted = parseIssue(file, `${text}\nPerson note: ask finance.\n`)
    const retitled = parseIssue(file, text.replace('# Card limits', '# Card limits (EU)'))
    const statusOnly = parseIssue(file, text.replace('Status: open', 'Status: Open'))
    for (const issue of [edited, noted, retitled]) expect(planTriageIssues([issue], []).remove, issue.title).toEqual([])
    expect(planTriageIssues([statusOnly], []).remove).toEqual([file])
    // Tickets written before the app recorded a fingerprint count as touched
    expect(planTriageIssues([parseIssue(file, text.replace(/^Generated: .*\n/m, ''))], []).remove).toEqual([])
  })

  it('numbers from 01 when there are no tickets', () => {
    expect(planTriageIssues([], [gap()]).create[0]!.file).toBe('issues/01-card-limits.md')
  })
})
