/**
 * A wayfinder ticket in `.scratch/<feature>/issues/NN-<slug>.md`: a title, header lines
 * (`Type:`, `Status:`, `Blocked by:` …), `## Question`, then `## Answer` / `## Comments`
 * once someone works on it.
 */
export interface PlanIssue {
  /** Relative to the feature folder (`issues/03-pay-limits.md`). */
  file: string
  number: number
  title: string
  /** `grilling` | `research` | `prototype` | `task`, or whatever a skill wrote. */
  type?: string
  /** `open` | `claimed` | `resolved` (lower-cased). */
  status?: string
  /** `triage` or `plan` for tickets the app wrote. */
  source?: string
  /** Plan task id (`Task: T3`) on `Type: task` tickets. */
  task?: string
  /** Ticket numbers from `Blocked by: 02, 03`. */
  blockedBy: number[]
  question?: string
  why?: string
  recommendation?: string
  /** `Blocking: yes`: planning can't start until it is answered. */
  blocking: boolean
  answer?: string
  answered: boolean
  commented: boolean
  /** Unchanged (apart from `Status:`) since the app wrote it, per its `Generated:` hash. */
  pristine: boolean
}

/** Ticket types answered while grilling (the first planning stage). */
export const GRILLING_TYPES = ['grilling', 'research']

/** Open grilling/research tickets, blocking first, then by number. */
export function openQuestions(issues: PlanIssue[]): PlanIssue[] {
  return issues
    .filter(i => GRILLING_TYPES.includes(i.type ?? '') && i.status !== 'resolved' && i.status !== 'closed')
    .sort((a, b) => Number(b.blocking) - Number(a.blocking) || a.number - b.number)
}
