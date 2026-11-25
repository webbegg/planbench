import type { JSONContent } from '@tiptap/core'

/**
 * Planning stages after the Brief (the notebook's own doc, i.e. the work item).
 * Order and responsibilities follow the PLAN module: Research (what is true) →
 * Specification (what must be true) → Technical Design (how) → Implementation Plan
 * (deliver). `quick` compresses all four into one document for low-risk work.
 */
export type StageKey = 'research' | 'spec' | 'design' | 'plan' | 'quick'

export type RiskLevel = 'low' | 'normal' | 'high'

/** A receipt for one exact version: the stage fingerprint plus the upstream fingerprints it was built on. */
export interface StageApproval {
  fingerprint: string
  upstream: Partial<Record<StageKey, string>>
  approvedAt: string
}

export interface StageRecord {
  key: StageKey
  /** Editor document (TipTap JSON). */
  doc?: JSONContent
  /** Markdown export of `doc`; the fingerprint is computed from it. */
  docMarkdown: string
  /** sha256 of the normalized markdown, computed server-side on every save. */
  fingerprint: string
  updatedAt: string
  approval?: StageApproval
}

/**
 * - `empty`: nothing written yet.
 * - `draft`: written, never approved.
 * - `changed`: edited after approval, so the approval no longer covers it.
 * - `stale`: content still matches its approval, but an upstream stage changed.
 * - `approved`: approval matches this exact content and the current upstream approvals.
 */
export type StageStatus = 'empty' | 'draft' | 'changed' | 'stale' | 'approved'

export interface StageState {
  key: StageKey
  status: StageStatus
  /** True while an upstream stage is not approved; locked stages are read-only. */
  locked: boolean
  /** First upstream stage that is not approved. */
  blockedBy?: StageKey
  record?: StageRecord
}
