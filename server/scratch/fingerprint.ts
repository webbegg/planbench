import { createHash } from 'node:crypto'

/** sha256 of the stage markdown, ignoring line-ending style and outer whitespace. */
export function stageFingerprint(markdown: string): string {
  return createHash('sha256').update(markdown.replace(/\r\n?/g, '\n').trim()).digest('hex')
}
