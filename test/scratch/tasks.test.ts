import { describe, expect, it } from 'vitest'
import { parseIssue } from '../../server/scratch/issues'
import { parsePlanTasks, planTaskIssues, renderTaskIssue } from '../../server/scratch/tasks'

const PLAN = `> Bounded tasks.

Based on: Specification.

## Tasks

### T1: Store card limits

- **Outcome:** Limits are saved per card
- **Owns:** REQ-001, AC-001
- **Depends on:** none
- **Done when:** the store test passes

### T2 — Validate payments

- **Outcome:** Payments over the limit are refused
- **Depends on:** T1
- **Verify with:** pnpm test

### T3:

- **Outcome:**
- **Depends on:**

### T4: Wire the UI

- **Depends on:** T1, T2 (both merged)

## Dependencies and parallel work

\`\`\`text
T1 → T2
\`\`\`
`

const QUICK = `## Facts

x

## Tasks

- **T1:** Rename the button. Done when: the label reads "Pay".
- **T2:** Update the docs
  with the new name.
- **T3:** Done when:
`

describe('parsePlanTasks', () => {
  it('reads the "### Tn: title" blocks under ## Tasks, with their dependencies', () => {
    const tasks = parsePlanTasks(PLAN)
    expect(tasks.map(t => [t.id, t.title, t.dependsOn])).toEqual([
      ['T1', 'Store card limits', []],
      ['T2', 'Validate payments', ['T1']],
      ['T4', 'Wire the UI', ['T1', 'T2']]
    ])
    expect(tasks[0]!.body).toBe([
      '- **Outcome:** Limits are saved per card',
      '- **Owns:** REQ-001, AC-001',
      '- **Depends on:** none',
      '- **Done when:** the store test passes'
    ].join('\n'))
  })

  it('skips template blocks that were never filled in', () => {
    expect(parsePlanTasks(PLAN).some(t => t.id === 'T3')).toBe(false)
  })

  it('reads quick-plan bullets "- **Tn:** text"', () => {
    const tasks = parsePlanTasks(QUICK)
    expect(tasks.map(t => [t.id, t.title])).toEqual([
      ['T1', 'Rename the button'],
      ['T2', 'Update the docs with the new name']
    ])
    expect(tasks[0]!.body).toBe('Rename the button. Done when: the label reads "Pay".')
  })

  it('finds nothing without a ## Tasks section', () => {
    expect(parsePlanTasks('# Plan\n\n### T1: Lost\n')).toEqual([])
  })
})

describe('renderTaskIssue', () => {
  it('writes a task ticket that parseIssue reads back', () => {
    const [t1, t2] = parsePlanTasks(PLAN)
    const { file, text } = renderTaskIssue(t2!, 5, [4])
    expect(file).toBe('issues/05-validate-payments.md')
    expect(text.split('\n')).toEqual([
      '# T2: Validate payments', '',
      'Type: task',
      'Status: open',
      'Task: T2',
      'Blocked by: 04',
      'Source: plan',
      expect.stringMatching(/^Generated: [0-9a-f]{16}$/) as unknown as string,
      'Map: [map](../map.md)', '',
      '## Task', '',
      '- **Outcome:** Payments over the limit are refused',
      '- **Depends on:** T1',
      '- **Verify with:** pnpm test', ''
    ])
    expect(parseIssue(file, text)).toMatchObject({ number: 5, type: 'task', status: 'open', task: 'T2', source: 'plan', blockedBy: [4] })
    expect(parseIssue('issues/04-x.md', renderTaskIssue(t1!, 4, []).text).blockedBy).toEqual([])
  })
})

describe('planTaskIssues', () => {
  const tasks = parsePlanTasks(PLAN)

  it('numbers new tickets after every existing ticket and links Blocked by to ticket numbers', () => {
    const existing = [parseIssue('issues/02-limits.md', '# Limits\n\nType: grilling\nStatus: resolved\n')]
    const plan = planTaskIssues(existing, tasks)
    expect(plan.remove).toEqual([])
    expect(plan.create.map(c => c.file)).toEqual(['issues/03-store-card-limits.md', 'issues/04-validate-payments.md', 'issues/05-wire-the-ui.md'])
    expect(parseIssue(plan.create[2]!.file, plan.create[2]!.text).blockedBy).toEqual([3, 4])
  })

  it('rewrites its own untouched tickets in place and keeps the ones work has started on', () => {
    const first = planTaskIssues([], tasks).create.map(c => parseIssue(c.file, c.text))
    // T1 was claimed by a coding agent; T4 no longer exists in the plan
    const claimed = { ...first[0]!, status: 'in-progress' }
    const old = renderTaskIssue({ id: 'T9', title: 'Old', body: 'x', dependsOn: [] }, 9, [])
    const stale = parseIssue(old.file, old.text)
    const plan = planTaskIssues([claimed, first[1]!, first[2]!, stale], tasks)
    expect(plan.remove.sort()).toEqual(['issues/02-validate-payments.md', 'issues/03-wire-the-ui.md', 'issues/09-old.md'])
    // Without a matching Generated: hash a ticket counts as touched and stays
    const handmade = parseIssue('issues/09-old.md', '# T9: Old\n\nType: task\nStatus: open\nTask: T9\nSource: plan\n')
    expect(planTaskIssues([handmade], tasks).remove).toEqual([])
    expect(plan.create.map(c => c.file)).toEqual(['issues/02-validate-payments.md', 'issues/03-wire-the-ui.md'])
    expect(plan.kept).toEqual(['issues/01-store-card-limits.md'])
  })

  it('keeps an open plan ticket a person edited (B1)', () => {
    const [first] = planTaskIssues([], tasks).create
    const edited = parseIssue(first!.file, `${first!.text}\nPerson note: use src/retry.ts\n`)
    const plan = planTaskIssues([edited], tasks)
    expect(plan.remove).toEqual([])
    expect(plan.kept).toEqual([first!.file])
  })

  it('never touches tickets a person wrote, and reuses one already covering a task', () => {
    const mine = parseIssue('issues/01-mine.md', '# T1: Mine\n\nType: task\nStatus: open\nTask: T1\n')
    const plan = planTaskIssues([mine], tasks)
    expect(plan.remove).toEqual([])
    expect(plan.kept).toEqual(['issues/01-mine.md'])
    expect(plan.create.map(c => c.file)).toEqual(['issues/02-validate-payments.md', 'issues/03-wire-the-ui.md'])
    expect(parseIssue(plan.create[0]!.file, plan.create[0]!.text).blockedBy).toEqual([1])
  })
})
