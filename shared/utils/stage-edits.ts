import type { StageEdit } from '../types/stage-chat'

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

const EDIT_BLOCK = /<edit>\s*<find>([\s\S]*?)<\/find>\s*<replace>([\s\S]*?)<\/replace>\s*<\/edit>/g
const ANY_BLOCK = /<edit>[\s\S]*?<\/edit>/g

// The newline right after an opening tag and right before a closing tag belongs to the format, not the content
function inner(text: string) {
  return text.replace(/^\r?\n/, '').replace(/\r?\n$/, '')
}

export interface ParsedReply {
  /** The conversational part, edit blocks removed. */
  text: string
  edits: StageEdit[]
  /** True while an `<edit>` block has started but not finished (streaming). */
  pending: boolean
}

export function parseAssistantReply(content: string): ParsedReply {
  const edits: StageEdit[] = []
  for (const match of content.matchAll(EDIT_BLOCK)) {
    edits.push({ find: inner(match[1]!), replace: inner(match[2]!) })
  }
  let text = content.replace(ANY_BLOCK, '\n')
  const open = text.indexOf('<edit>')
  const pending = open !== -1
  if (pending) text = text.slice(0, open)
  text = text.replace(/\n{3,}/g, '\n\n').trim()
  return { text, edits, pending }
}
