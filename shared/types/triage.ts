import type { RiskLevel } from './stages'

/**
 * Triage reads the intake (Brief + sources) and the repository, then decides whether
 * there is enough to plan. Gaps follow the wayfinder split: a gap is a question sharp
 * enough to ticket (`issues/NN-*.md`), fog is what can't be phrased sharply yet
 * (the map's "Not yet specified" section).
 */
export type TriageVerdict = 'ready' | 'needs-info'

/** `grilling`: only the human can answer. `research`: a fact that can be looked up. */
export type TriageGapType = 'grilling' | 'research'

export interface TriageGap {
  type: TriageGapType
  /** Short ticket title. */
  title: string
  question: string
  why: string
  /** Planning can't start until it is answered. */
  blocking: boolean
  /** Triage's recommended answer, for the user to accept or correct while grilling. */
  recommendation?: string
  /** 2–4 mutually exclusive answers, each with what choosing it means. */
  options?: TriageOption[]
  /** Index into `options` of the recommended one. */
  recommendedOption?: number
  /** Ticket written for this gap, relative to the feature folder (`issues/03-pay-limits.md`). */
  issue?: string
}

export interface TriageOption {
  /** A few words. */
  label: string
  /** One sentence: what choosing it means for the plan. */
  consequence: string
}

export interface TriageArea {
  path: string
  why: string
}

export interface TriageResult {
  verdict: TriageVerdict
  /** Recommended planning depth; the user accepts or overrides it. */
  risk: RiskLevel
  /** What triage understood the task to be, in two or three sentences. */
  summary: string
  /** Why this depth (risk categories hit, blast radius, reversibility). */
  reasons: string[]
  touchedAreas: TriageArea[]
  /** Most blocking first. */
  gaps: TriageGap[]
  /** Loose areas for the map's "Not yet specified" section. */
  fog: string[]
}

/** Stored in `state.json`. */
export interface TriageRecord extends TriageResult {
  /** Fingerprint of the intake triage read (Brief minus the sections triage and grilling write, plus source ids). */
  inputFingerprint: string
  ranAt: string
}

export interface TriageView {
  triage?: TriageRecord
  /** The intake changed since triage ran. */
  stale: boolean
}
