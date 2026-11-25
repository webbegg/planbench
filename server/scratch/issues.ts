import type { PlanIssue } from '../../shared/types/issue'
import type { TriageGap } from '../../shared/types/triage'
import { docTitle, getField, getSection, parseScratchDoc, serializeScratchDoc, setField, setSection } from './format'

/**
 * Wayfinder tickets (see `PlanIssue`). Tickets the app writes carry `Source: triage` so a re-run
 * can replace its own untouched tickets without ever deleting anything a person wrote.
 */
export type IssueInfo = PlanIssue

export const ISSUE_FILE = /^(\d{2,3})-[a-z0-9][a-z0-9-]*\.md$/
/** A ticket path relative to the feature folder. */
export const ISSUE_PATH = /^issues\/(\d{2,3})-[a-z0-9][a-z0-9-]*\.md$/
/** Longest gist written to the map's Decisions so far. */
export const DECISION_MAX_CHARS = 200

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim()
const sameQuestion = (value: string | undefined) => (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function issueSlug(title: string) {
  return title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '') || 'question'
}

export function parseIssue(file: string, text: string): IssueInfo {
  const doc = parseScratchDoc(text)
  const name = file.split('/').at(-1)!
  const paragraphs = getSection(doc.body, 'Question')?.split(/\n\s*\n/).map(p => p.trim()) ?? []
  const labelled = (label: string) => {
    const found = paragraphs.find(p => p.startsWith(`${label}:`))
    return found?.slice(label.length + 1).trim() || undefined
  }
  const question = paragraphs[0]
  const why = labelled('Why it matters')
  const recommendation = labelled('Recommended answer')
  const answer = getSection(doc.body, 'Answer')
  const task = getField(doc, 'Task')?.toUpperCase()
  return {
    file,
    number: Number(ISSUE_FILE.exec(name)?.[1] ?? 0),
    title: docTitle(doc) ?? name,
    type: getField(doc, 'Type') || undefined,
    status: getField(doc, 'Status')?.toLowerCase() || undefined,
    source: getField(doc, 'Source') || undefined,
    ...(task && { task }),
    blockedBy: [...(getField(doc, 'Blocked by') ?? '').matchAll(/\d+/g)].map(m => Number(m[0])),
    ...(question && { question }),
    ...(why && { why }),
    ...(recommendation && { recommendation }),
    blocking: /^(yes|true)$/i.test(getField(doc, 'Blocking') ?? ''),
    ...(answer && { answer }),
    answered: answer !== undefined,
    commented: getSection(doc.body, 'Comments') !== undefined
  }
}

/**
 * Resolves a ticket the wayfinder way: the answer under `## Answer` (before `## Comments`,
 * replacing an earlier answer) and `Status: resolved`. Every other line is kept.
 */
export function resolveIssueText(text: string, answer: string): string {
  const doc = setField(parseScratchDoc(text), 'Status', 'resolved')
  let body = doc.body
  const content = answer.trim()
  if (getSection(body, 'Answer') === undefined) {
    const comments = body.search(/^## Comments[ \t]*$/m)
    if (comments >= 0) {
      body = `${body.slice(0, comments)}## Answer\n\n${content}\n\n${body.slice(comments)}`
      return serializeScratchDoc({ ...doc, body })
    }
  }
  body = setSection(body, 'Answer', content)
  return serializeScratchDoc({ ...doc, body: body.endsWith('\n') ? body : `${body}\n` })
}

/**
 * Adds the map's index line for a resolved ticket, `- [title](file): gist`, to "Decisions so far",
 * replacing that ticket's earlier line. Comments and other lines in the section are kept.
 */
export function addDecision(mapBody: string, issue: Pick<PlanIssue, 'file' | 'title'>, gist: string): string {
  const flat = oneLine(gist)
  const short = flat.length > DECISION_MAX_CHARS ? `${flat.slice(0, DECISION_MAX_CHARS)}…` : flat
  const line = `- [${oneLine(issue.title).replace(/[[\]]/g, '')}](${issue.file}): ${short}`
  const current = getSection(mapBody, 'Decisions so far') ?? ''
  const lines = current.split('\n')
  const earlier = lines.findIndex(l => l.includes(`](${issue.file})`))
  if (earlier >= 0) {
    lines.splice(earlier, 1, line)
    return setSection(mapBody, 'Decisions so far', lines.join('\n'))
  }
  while (lines.length && !lines.at(-1)!.trim()) lines.pop()
  const lastBullet = lines.findLastIndex(l => /^\s*- /.test(l))
  if (lastBullet >= 0) lines.splice(lastBullet + 1, 0, line)
  else lines.push(...(lines.length ? ['', line] : [line]))
  return setSection(mapBody, 'Decisions so far', lines.join('\n'))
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
