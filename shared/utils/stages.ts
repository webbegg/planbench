import type { RiskLevel, StageKey, StageRecord, StageState } from '../types/stages'

export const RISK_LEVELS: RiskLevel[] = ['low', 'normal', 'high']

const PIPELINE: StageKey[] = ['research', 'spec', 'design', 'plan']

export const STAGE_INFO: Record<StageKey, { label: string, question: string, icon: string }> = {
  research: { label: 'Research', question: 'What is true?', icon: 'i-lucide-search' },
  spec: { label: 'Specification', question: 'What must be true?', icon: 'i-lucide-file-check' },
  design: { label: 'Technical design', question: 'How will we satisfy it?', icon: 'i-lucide-blocks' },
  plan: { label: 'Implementation plan', question: 'How do we deliver it?', icon: 'i-lucide-list-tree' },
  quick: { label: 'Quick plan', question: 'Low-risk change, one document', icon: 'i-lucide-zap' }
}

export function isStageKey(value: unknown): value is StageKey {
  return typeof value === 'string' && value in STAGE_INFO
}

export function isRiskLevel(value: unknown): value is RiskLevel {
  return typeof value === 'string' && (RISK_LEVELS as string[]).includes(value)
}

/** Stages a notebook runs for its risk level, in order. */
export function stagesFor(risk: RiskLevel): StageKey[] {
  return risk === 'low' ? ['quick'] : [...PIPELINE]
}

/** Stages that must be approved before `key` (empty when `key` is not part of the pipeline). */
export function upstreamOf(key: StageKey, risk: RiskLevel): StageKey[] {
  const order = stagesFor(risk)
  const i = order.indexOf(key)
  return i < 0 ? [] : order.slice(0, i)
}

function sameBinding(a: Partial<Record<StageKey, string>>, b: Partial<Record<StageKey, string>>) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<StageKey>
  for (const k of keys) if (a[k] !== b[k]) return false
  return true
}

/**
 * Deterministic stage status. An approval counts only for the exact fingerprint it
 * recorded and only while its upstream binding equals the current upstream approvals,
 * so any upstream change invalidates everything after it (transitively).
 */
export function computeStageStates(risk: RiskLevel, records: Partial<Record<StageKey, StageRecord>>): StageState[] {
  const approvedFp: Partial<Record<StageKey, string>> = {}
  let blockedBy: StageKey | undefined
  return stagesFor(risk).map((key) => {
    const record = records[key]
    const binding = { ...approvedFp }
    const approval = record?.approval
    let status: StageState['status']
    if (!record || (!record.docMarkdown.trim() && !approval)) status = 'empty'
    else if (!approval) status = 'draft'
    else if (approval.fingerprint !== record.fingerprint) status = 'changed'
    else if (!sameBinding(approval.upstream, binding)) status = 'stale'
    else status = 'approved'

    const state: StageState = { key, status, locked: !!blockedBy, ...(blockedBy && { blockedBy }), ...(record && { record }) }
    if (status === 'approved' && !blockedBy) approvedFp[key] = record!.fingerprint
    else blockedBy ??= key
    return state
  })
}

/**
 * What follows approving `approved`: open the next stage, and have the AI draft it when it is still
 * empty. Undefined when the approval did not take or `approved` was the last stage.
 */
export function afterApproval(states: StageState[], approved: StageKey): { next: StageKey, draft: boolean } | undefined {
  const i = states.findIndex(s => s.key === approved)
  const next = states[i + 1]
  if (i < 0 || states[i]!.status !== 'approved' || !next || next.locked) return undefined
  return { next: next.key, draft: next.status === 'empty' }
}

/** The chat message that has the AI write the first draft of a stage. */
export function draftPrompt(key: StageKey): string {
  return `Draft the ${STAGE_INFO[key].label} now: fill every section from the Brief and its decisions, the sources, the repository and the approved earlier stages. Mark guesses with [ASSUMPTION], and end with the questions I need to answer to finish it.`
}

/** Upstream fingerprints an approval of `key` would bind to, or undefined if an upstream stage is not approved. */
export function approvalBinding(risk: RiskLevel, records: Partial<Record<StageKey, StageRecord>>, key: StageKey) {
  const states = computeStageStates(risk, records)
  const target = states.find(s => s.key === key)
  if (!target || target.locked) return undefined
  const binding: Partial<Record<StageKey, string>> = {}
  for (const up of upstreamOf(key, risk)) binding[up] = records[up]!.fingerprint
  return binding
}
