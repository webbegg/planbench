import type { TriageGap } from '../../shared/types/triage'
import { docTitle, getField, getSection, parseScratchDoc } from './format'

/**
 * Wayfinder tickets in `.scratch/<feature>/issues/NN-<slug>.md`: a title, header lines
 * (`Type:`, `Status:`, `Blocked by:` …), `## Question`, then `## Answer` / `## Comments`
 * once someone works on it. Tickets the app writes carry `Source: triage` so a re-run can
 * replace its own untouched tickets without ever deleting anything a person wrote.
 */
export interface IssueInfo {
  /** Relative to the feature folder. */
  file: string
  number: number
  title: string
  type?: string
  status?: string
  source?: string
  question?: string
  answered: boolean
  commented: boolean
}

export const ISSUE_FILE = /^(\d{2,3})-[a-z0-9][a-z0-9-]*\.md$/

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim()
const sameQuestion = (value: string | undefined) => (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function issueSlug(title: string) {
  return title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '') || 'question'
}

export function parseIssue(file: string, text: string): IssueInfo {
  const doc = parseScratchDoc(text)
  const name = file.split('/').at(-1)!
  const question = getSection(doc.body, 'Question')?.split(/\n\s*\n/)[0]?.trim()
  return {
    file,
    number: Number(ISSUE_FILE.exec(name)?.[1] ?? 0),
    title: docTitle(doc) ?? name,
    type: getField(doc, 'Type') || undefined,
    status: getField(doc, 'Status')?.toLowerCase() || undefined,
    source: getField(doc, 'Source') || undefined,
    ...(question && { question }),
    answered: getSection(doc.body, 'Answer') !== undefined,
    commented: getSection(doc.body, 'Comments') !== undefined
  }
}

export function renderGapIssue(gap: TriageGap, number: number) {
  const file = `issues/${String(number).padStart(2, '0')}-${issueSlug(gap.title)}.md`
  const lines = [
    `# ${oneLine(gap.title)}`, '',
    `Type: ${gap.type}`,
    'Status: open',
    'Blocked by:',
    `Blocking: ${gap.blocking ? 'yes' : 'no'}`,
    'Source: triage',
    'Map: [map](../map.md)', '',
    '## Question', '',
    gap.question.trim(), '',
    `Why it matters: ${oneLine(gap.why)}`, '',
    ...(gap.recommendation?.trim() ? [`Recommended answer: ${gap.recommendation.trim()}`, ''] : [])
  ]
  return { file, text: lines.join('\n') }
}

/** Untouched tickets from an earlier triage: no answer, no comments, never claimed or resolved. */
function replaceable(issue: IssueInfo) {
  return issue.source === 'triage' && !issue.answered && !issue.commented && (!issue.status || issue.status === 'open')
}

/**
 * Which ticket files a triage run removes and creates. `issueFor[i]` is the ticket of `gaps[i]`:
 * an existing one asking the same question, or a new one numbered after the highest kept number.
 */
export function planTriageIssues(existing: IssueInfo[], gaps: TriageGap[]) {
  const remove = existing.filter(replaceable).map(i => i.file)
  const kept = existing.filter(i => !replaceable(i))
  let next = Math.max(0, ...kept.map(i => i.number)) + 1
  const create: { file: string, text: string }[] = []
  const issueFor = gaps.map((gap) => {
    const match = kept.find(i => sameQuestion(i.question) === sameQuestion(gap.question))
    if (match) return match.file
    const rendered = renderGapIssue(gap, next++)
    create.push(rendered)
    return rendered.file
  })
  return { remove, create, issueFor }
}
