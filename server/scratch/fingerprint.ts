import { createHash } from 'node:crypto'
import { getSection, setSection } from './format'

/** sha256 of the stage markdown, ignoring line-ending style and outer whitespace. */
export function stageFingerprint(markdown: string): string {
  return createHash('sha256').update(markdown.replace(/\r\n?/g, '\n').trim()).digest('hex')
}

/** Map sections written by triage (fog) and grilling (resolved decisions), not by the requester. */
export const TRIAGE_OWNED_SECTIONS = ['Not yet specified', 'Decisions so far']

/** What triage read: the Brief without the sections triage and grilling write, plus the source ids. */
export function triageInputFingerprint(briefMarkdown: string, sourceIds: string[]): string {
  let body = briefMarkdown.replace(/\r\n?/g, '\n')
  for (const heading of TRIAGE_OWNED_SECTIONS) {
    if (getSection(body, heading) !== undefined) body = setSection(body, heading, '')
  }
  return stageFingerprint(`${body.trim()}\n\n${[...sourceIds].sort().join(',')}`)
}
