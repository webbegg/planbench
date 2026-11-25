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
  /** `## Options`: `- A. <label> — <consequence>` lines. */
  options?: IssueOption[]
  /** `Recommended: A`: the key of the recommended option (only when it names one). */
  recommended?: string
  /** `Assumption:` on a deferred ticket: what the plan assumes until someone decides. */
  assumption?: string
  /** `Blocking: yes`: planning can't start until it is answered. */
  blocking: boolean
  answer?: string
  answered: boolean
  commented: boolean
  /** Unchanged (apart from `Status:`) since the app wrote it, per its `Generated:` hash. */
  pristine: boolean
}

export interface IssueOption {
  /** `A`, `B`, … */
  key: string
  label: string
  consequence?: string
}

/**
 * Key for a question card: changes when the ticket's question or options change (a re-run can
 * rewrite the same file), so a pick made on the old options is never recorded against the new ones.
 */
export function questionCardKey(issue: Pick<PlanIssue, 'file' | 'question' | 'options' | 'recommendation'>): string {
  return `${issue.file}\u0000${JSON.stringify([issue.question, issue.options, issue.recommendation])}`
}

/** The answer recorded when an option is picked. */
export function optionAnswer(option: IssueOption): string {
  return option.consequence ? `${option.label} — ${option.consequence}` : option.label
}

/** Ticket types answered while grilling (the first planning stage). */
export const GRILLING_TYPES = ['grilling', 'research']

const byBlockingThenNumber = (a: PlanIssue, b: PlanIssue) => Number(b.blocking) - Number(a.blocking) || a.number - b.number
const isQuestion = (i: PlanIssue) => GRILLING_TYPES.includes(i.type ?? '')

/** Open grilling/research tickets, blocking first, then by number (deferred ones are not open). */
export function openQuestions(issues: PlanIssue[]): PlanIssue[] {
  return issues
    .filter(i => isQuestion(i) && i.status !== 'resolved' && i.status !== 'closed' && i.status !== 'deferred')
    .sort(byBlockingThenNumber)
}

/** Questions someone chose to decide later; the plan runs on their `assumption` meanwhile. */
export function deferredQuestions(issues: PlanIssue[]): PlanIssue[] {
  return issues.filter(i => isQuestion(i) && i.status === 'deferred').sort(byBlockingThenNumber)
}
