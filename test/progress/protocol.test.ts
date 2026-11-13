import { describe, expect, it } from 'vitest'
import { parseProgressMarkdown, renderProgressTemplate } from '../../server/progress/protocol'

const sample = `# Progress: Checkout Apple Pay
<!-- artifactos-progress v1 -->

## Tasks
| id | task | status | spec | evidence |
| --- | --- | --- | --- | --- |
| T1 | Add the payment button | done | S1 | commit abc123 |
| T2 | Wire the \\| pipe parser | In Progress | S1,S2 | PR #12 |
| T3 | Validate cards | wip | S2 | |
| T4 | Write docs | TODO | | |
| T5 | Old idea | dropped | S3 | superseded |
| T6 | Waiting on API | Blocked | S2 | needs key | extra column |
| T7 | Something odd | maybe | | |

## Log
- 2026-11-13T10:00Z T1 started
- 2026-11-13T11:00Z T1 done
`

describe('parseProgressMarkdown', () => {
  const parsed = parseProgressMarkdown(sample)

  it('reads the title and the tasks table', () => {
    expect(parsed.title).toBe('Checkout Apple Pay')
    expect(parsed.tasks.map(t => t.id)).toEqual(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'])
    expect(parsed.tasks[0]).toEqual({ id: 'T1', title: 'Add the payment button', status: 'done', spec: 'S1', evidence: 'commit abc123' })
  })

  it('normalizes status aliases case-insensitively', () => {
    expect(parsed.tasks.map(t => t.status)).toEqual(['done', 'in_progress', 'in_progress', 'pending', 'dropped', 'blocked', 'pending'])
  })

  it('warns about unknown statuses', () => {
    expect(parsed.warnings).toEqual([expect.stringContaining('T7')])
    expect(parsed.warnings[0]).toContain('maybe')
  })

  it('unescapes pipes and ignores extra columns', () => {
    expect(parsed.tasks[1]!.title).toBe('Wire the | pipe parser')
    expect(parsed.tasks[1]!.spec).toBe('S1,S2')
    expect(parsed.tasks[5]!.evidence).toBe('needs key')
  })

  it('leaves empty optional cells undefined', () => {
    expect(parsed.tasks[3]).toEqual({ id: 'T4', title: 'Write docs', status: 'pending' })
  })

  it('reads the log bullets', () => {
    expect(parsed.log).toEqual(['2026-11-13T10:00Z T1 started', '2026-11-13T11:00Z T1 done'])
  })

  it('counts tasks by status', () => {
    expect(parsed.counts).toEqual({ pending: 2, in_progress: 2, done: 1, blocked: 1, dropped: 1 })
  })

  it('warns when the tasks table is missing', () => {
    const empty = parseProgressMarkdown('# Progress: X\n\n## Tasks\n\nnothing yet\n')
    expect(empty.tasks).toEqual([])
    expect(empty.warnings).toEqual([expect.stringMatching(/table/i)])
  })
})

describe('renderProgressTemplate', () => {
  it('renders a v1 file that parses back cleanly', () => {
    const md = renderProgressTemplate('Checkout | Apple Pay')
    expect(md).toContain('<!-- artifactos-progress v1 -->')
    expect(md).toContain('| id | task | status | spec | evidence |')
    const parsed = parseProgressMarkdown(md)
    expect(parsed.title).toBe('Checkout | Apple Pay')
    expect(parsed.warnings).toEqual([])
    expect(parsed.tasks).toHaveLength(1)
    expect(parsed.tasks[0]!.status).toBe('pending')
  })
})
