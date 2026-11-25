import { createHash } from 'node:crypto'
import type { IssueOption, PlanIssue } from '../../shared/types/issue'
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

/** Header fields left out of a ticket's content hash: the workflow changes them, not the content. */
const UNHASHED_FIELD = /^(?:Status|Generated|Assumption):/i

const OPTION_KEYS = 'ABCDEF'
/** `- A. label — consequence` (the consequence is optional). */
const OPTION_LINE = /^\s*[-*]\s+([A-F])[.)]\s+(.+?)(?:\s+[—–]\s+(.+))?\s*$/

function parseOptions(section: string | undefined): IssueOption[] | undefined {
  const options = (section ?? '').split('\n').flatMap((line) => {
    const m = OPTION_LINE.exec(line)
    return m ? [{ key: m[1]!, label: m[2]!.trim(), ...(m[3]?.trim() && { consequence: m[3].trim() }) }] : []
  })
  return options.length ? options : undefined
}

/** Hash of a ticket's title, header fields (minus Status/Generated) and body. */
export function ticketContentHash(text: string): string {
  const doc = parseScratchDoc(text)
  const head = doc.headLines.filter(line => !UNHASHED_FIELD.test(line))
  return createHash('sha256').update(`${head.join('\n')}\n\0${doc.body.trimEnd()}`).digest('hex').slice(0, 16)
}

/**
 * Adds `Generated: <hash>` after the `Source:` line, so a later run can tell whether anyone has
 * edited the ticket since the app wrote it (`pristine`).
 */
export function stampGenerated(lines: string[]): string {
  const text = lines.join('\n')
  const at = lines.findIndex(line => /^Source:/i.test(line))
  const stamped = [...lines]
  stamped.splice(at + 1, 0, `Generated: ${ticketContentHash(text)}`)
  return stamped.join('\n')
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
  const generated = getField(doc, 'Generated')
  const options = parseOptions(getSection(doc.body, 'Options'))
  const recommendedKey = getField(doc, 'Recommended')?.trim().toUpperCase()
  const recommended = options?.some(o => o.key === recommendedKey) ? recommendedKey : undefined
  const assumption = getField(doc, 'Assumption')?.trim()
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
    ...(options && { options }),
    ...(recommended && { recommended }),
    ...(assumption && { assumption }),
    blocking: /^(yes|true)$/i.test(getField(doc, 'Blocking') ?? ''),
    ...(answer && { answer }),
    answered: answer !== undefined,
    commented: getSection(doc.body, 'Comments') !== undefined,
    pristine: !!generated && generated === ticketContentHash(text)
  }
}

/**
 * Resolves a ticket the wayfinder way: the answer under `## Answer` (before `## Comments`,
 * replacing an earlier answer) and `Status: resolved`. Every other line is kept.
 */
export function resolveIssueText(text: string, answer: string): string {
  const parsed = setField(parseScratchDoc(text), 'Status', 'resolved')
  // A deferred ticket's assumption ends with the answer
  const doc = { ...parsed, headLines: parsed.headLines.filter(line => !/^Assumption:/i.test(line)) }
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

/** "Decide later": `Status: deferred` and the `Assumption:` the plan runs on meanwhile. */
export function deferIssueText(text: string, assumption: string): string {
  const doc = setField(setField(parseScratchDoc(text), 'Status', 'deferred'), 'Assumption', oneLine(assumption))
  return serializeScratchDoc(doc)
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

export function renderGapIssue(gap: TriageGap, number: number, source = 'triage') {
  const file = `issues/${String(number).padStart(2, '0')}-${issueSlug(gap.title)}.md`
  const options = (gap.options ?? []).slice(0, OPTION_KEYS.length)
  const recommended = gap.recommendedOption !== undefined && options[gap.recommendedOption] ? OPTION_KEYS[gap.recommendedOption] : undefined
  const lines = [
    `# ${oneLine(gap.title)}`, '',
    `Type: ${gap.type}`,
    'Status: open',
    'Blocked by:',
    `Blocking: ${gap.blocking ? 'yes' : 'no'}`,
    ...(recommended ? [`Recommended: ${recommended}`] : []),
    `Source: ${source}`,
    'Map: [map](../map.md)', '',
    '## Question', '',
    gap.question.trim(), '',
    `Why it matters: ${oneLine(gap.why)}`, '',
    ...(gap.recommendation?.trim() ? [`Recommended answer: ${gap.recommendation.trim()}`, ''] : []),
    ...(options.length
      ? ['## Options', '', ...options.map((o, i) => `- ${OPTION_KEYS[i]}. ${oneLine(o.label).replace(/\s+[—–]\s+/g, ' - ')}${o.consequence.trim() ? ` — ${oneLine(o.consequence)}` : ''}`), '']
      : [])
  ]
  return { file, text: stampGenerated(lines) }
}

/**
 * A ticket the app wrote (`source`) that nobody has touched since: still open and byte-for-byte
 * what the app generated apart from `Status:`. Only these are ever removed or rewritten.
 */
export function untouched(issue: IssueInfo, source: string) {
  return issue.source === source && issue.pristine && !issue.answered && !issue.commented && (!issue.status || issue.status === 'open')
}

/**
 * Which ticket files a run removes and creates (`source`: `triage`, or `questions` for the Questions
 * tab). `issueFor[i]` is the ticket of `gaps[i]`: an existing one asking the same question, or a new
 * one numbered after the highest kept number. Only the source's own untouched tickets are replaced.
 */
export function planTriageIssues(existing: IssueInfo[], gaps: TriageGap[], source = 'triage', { replaceOwn = true } = {}) {
  // A full re-assessment (triage) replaces its own untouched tickets; "find more" only adds
  const replaceable = (issue: IssueInfo) => replaceOwn && untouched(issue, source)
  const remove = existing.filter(replaceable).map(i => i.file)
  const kept = existing.filter(i => !replaceable(i))
  let next = Math.max(0, ...kept.map(i => i.number)) + 1
  const create: { file: string, text: string }[] = []
  const issueFor = gaps.map((gap) => {
    const match = kept.find(i => sameQuestion(i.question) === sameQuestion(gap.question))
    if (match) return match.file
    const rendered = renderGapIssue(gap, next++, source)
    create.push(rendered)
    return rendered.file
  })
  return { remove, create, issueFor }
}
