import type { StageAnswer, StageEdit } from '../types/stage-chat'

/**
 * Wire format the stage chat model uses to propose document changes, inside its reply:
 *
 *   <edit>
 *   <find>
 *   exact markdown copied from the current stage document (empty = append at the end)
 *   </find>
 *   <replace>
 *   new markdown
 *   </replace>
 *   </edit>
 *
 * The server prompt (`server/ai/stage-chat.ts`) teaches this format; the client turns
 * each edit into an inline tracked change the user accepts or rejects.
 */
export const EDIT_FORMAT_EXAMPLE = '<edit>\n<find>\nexact text from the document\n</find>\n<replace>\nnew text\n</replace>\n</edit>'

/**
 * While grilling, the model records an answer the user gave to a ticket:
 *
 *   <answer issue="issues/01-limits.md">
 *   the decision, in one or two sentences
 *   </answer>
 *
 * The client offers it as "Record answer"; nothing is written until the user does.
 */
export const ANSWER_FORMAT_EXAMPLE = '<answer issue="issues/NN-slug.md">\nthe decision, in one or two sentences\n</answer>'

const EDIT_BLOCK = /<edit>\s*<find>([\s\S]*?)<\/find>\s*<replace>([\s\S]*?)<\/replace>\s*<\/edit>/g
const ANSWER_BLOCK = /<answer(?:\s+issue="([^"]*)")?\s*>([\s\S]*?)<\/answer>/g
const ANY_BLOCK = /<edit>[\s\S]*?<\/edit>|<answer\b[^>]*>[\s\S]*?<\/answer>/g
const OPEN_BLOCK = /<edit>|<answer\b/
const TICKET = /^issues\/\d{2,3}-[a-z0-9][a-z0-9-]*\.md$/

// The newline right after an opening tag and right before a closing tag belongs to the format, not the content
function inner(text: string) {
  return text.replace(/^\r?\n/, '').replace(/\r?\n$/, '')
}

export interface ParsedReply {
  /** The conversational part, edit blocks removed. */
  text: string
  edits: StageEdit[]
  /** Answers to tickets the model recorded while grilling (valid ticket paths only). */
  answers: StageAnswer[]
  /** True while an `<edit>` or `<answer>` block has started but not finished (streaming). */
  pending: boolean
}

export function parseAssistantReply(content: string): ParsedReply {
  const edits: StageEdit[] = []
  for (const match of content.matchAll(EDIT_BLOCK)) {
    edits.push({ find: inner(match[1]!), replace: inner(match[2]!) })
  }
  const answers: StageAnswer[] = []
  for (const match of content.matchAll(ANSWER_BLOCK)) {
    const issue = match[1]?.trim() ?? ''
    const answer = match[2]!.trim()
    if (TICKET.test(issue) && answer) answers.push({ issue, answer })
  }
  let text = content.replace(ANY_BLOCK, '\n')
  const open = text.search(OPEN_BLOCK)
  const pending = open !== -1
  if (pending) text = text.slice(0, open)
  text = text.replace(/\n{3,}/g, '\n\n').trim()
  return { text, edits, answers, pending }
}
