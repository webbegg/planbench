import type { RiskLevel } from '../types/stages'

export type DepthRiskKey = 'data' | 'security' | 'contract' | 'concurrency' | 'delivery' | 'untested'

/** Risks that are hard to detect, undo or contain: any of them means the full pipeline at high risk. */
export const DEPTH_RISKS: { key: DepthRiskKey, label: string }[] = [
  { key: 'data', label: 'Changes stored data or has effects that are hard to undo (migrations, deletions, sends)' },
  { key: 'security', label: 'Touches auth, permissions, secrets or untrusted input' },
  { key: 'contract', label: 'Changes something others rely on (public API, CLI flags, config or file formats)' },
  { key: 'concurrency', label: 'Involves concurrency, background jobs, retries or ordering' },
  { key: 'delivery', label: 'Changes release, CI, deployment or dependencies' },
  { key: 'untested', label: 'No existing test would catch a regression here' }
]

export const SMALL_CHANGE_LABEL = 'Small and contained: one area, a few files, easy to review'

export interface DepthChecklist {
  risks: DepthRiskKey[]
  small: boolean
}

/** The planning depth when triage can't run (AI off): any risk → high; else small → low; else normal. */
export function depthFromChecklist({ risks, small }: DepthChecklist): { risk: RiskLevel, reasons: string[] } {
  const checked = DEPTH_RISKS.filter(r => risks.includes(r.key))
  if (checked.length) return { risk: 'high', reasons: checked.map(r => r.label) }
  if (small) return { risk: 'low', reasons: [SMALL_CHANGE_LABEL] }
  return { risk: 'normal', reasons: ['Not small enough for a single quick plan, and no high-risk area'] }
}
