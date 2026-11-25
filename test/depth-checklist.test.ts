import { describe, expect, it } from 'vitest'
import { DEPTH_RISKS, depthFromChecklist } from '../shared/utils/depth-checklist'

describe('depthFromChecklist (planning depth without AI)', () => {
  it('goes high when any hard-to-undo risk applies, and says which', () => {
    expect(depthFromChecklist({ risks: ['security', 'data'], small: true })).toEqual({
      risk: 'high',
      reasons: [DEPTH_RISKS.find(r => r.key === 'data')!.label, DEPTH_RISKS.find(r => r.key === 'security')!.label]
    })
  })

  it('goes low only for a small, contained change with no risk', () => {
    expect(depthFromChecklist({ risks: [], small: true }).risk).toBe('low')
  })

  it('is normal otherwise', () => {
    const { risk, reasons } = depthFromChecklist({ risks: [], small: false })
    expect(risk).toBe('normal')
    expect(reasons).toHaveLength(1)
  })

  it('ignores unknown keys', () => {
    expect(depthFromChecklist({ risks: ['nope' as never], small: true }).risk).toBe('low')
  })
})
