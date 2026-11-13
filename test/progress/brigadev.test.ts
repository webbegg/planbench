import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseBrigadevFeatureDoc } from '../../server/progress/brigadev'

const md = readFileSync(new URL('./fixtures/brigadev-feature.md', import.meta.url), 'utf8')

describe('parseBrigadevFeatureDoc', () => {
  const parsed = parseBrigadevFeatureDoc(md)
  const byId = Object.fromEntries(parsed.tasks.map(t => [t.id, t]))

  it('uses the first heading as the title', () => {
    expect(parsed.title).toBe('Intent Notebook')
  })

  it('reads every task line in order', () => {
    expect(parsed.tasks.map(t => t.id)).toEqual(['T0', 'T1', 'T3', 'T10', 'T11', 'T12', 'T13', 'T14'])
  })

  it('reads the status after "Status:" case-insensitively', () => {
    expect(byId.T0!.status).toBe('pending')
    expect(byId.T1!.status).toBe('done')
    expect(byId.T3!.status).toBe('done')
    expect(byId.T10!.status).toBe('blocked')
    expect(byId.T11!.status).toBe('in_progress')
  })

  it('reads the older "— status" form', () => {
    expect(byId.T12).toMatchObject({ status: 'pending', spec: 'S2' })
    expect(byId.T13).toMatchObject({ status: 'dropped', evidence: 'replaced by T3' })
  })

  it('maps [S…] to spec and ignores [—]', () => {
    expect(byId.T0!.spec).toBeUndefined()
    expect(byId.T3!.spec).toBe('S1,S2')
  })

  it('takes the task text as title and everything after the status as evidence', () => {
    expect(byId.T1!.title).toBe('bring in the editor template (minus collaboration/image upload)')
    expect(byId.T1!.evidence).toBe('(a1ab9cd, 29047e4, swrv pin). CSRF regression: RED with 5 failures → GREEN 14/14.')
    expect(byId.T10!.evidence).toBe('(no ANTHROPIC_API_KEY).')
    expect(byId.T11!.evidence).toBeUndefined()
    expect(byId.T11!.note).toBe('delegated (context backstop)')
  })

  it('falls back to pending with a warning when no status is found', () => {
    expect(byId.T14!.status).toBe('pending')
    expect(parsed.warnings).toEqual([expect.stringContaining('T14')])
  })

  it('reads the log and the specs', () => {
    expect(parsed.log).toEqual([
      'L1 (2026-11-13): "research how to build an app"',
      'L2 (2026-11-13): dialog decisions: local-first now, hosted later.',
      'L3: Storage deviates from research.'
    ])
    expect(parsed.specs?.map(s => s.id)).toEqual(['S1', 'S2', 'S7'])
    expect(parsed.specs?.[2]?.text).toBe('"track the status and the progress of the implementation". Decision: "Both: protocol + brigadev adapter".')
  })

  it('counts tasks by status', () => {
    expect(parsed.counts).toEqual({ pending: 3, in_progress: 1, done: 2, blocked: 1, dropped: 1 })
  })

  it('keeps only the last 50 log entries', () => {
    const log = Array.from({ length: 60 }, (_, i) => `- L${i + 1}: entry`).join('\n')
    const big = parseBrigadevFeatureDoc(`# X\n\n## Tasks\n- T1 [S1] inline: x. Status: done\n\n## Log\n${log}\n`)
    expect(big.log).toHaveLength(50)
    expect(big.log[0]).toBe('L11: entry')
  })
})
