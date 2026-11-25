/**
 * A small markdown reader for chat replies: paragraphs, headings, lists, fenced code, quotes,
 * rules, and inline code / bold / italic / http(s) links. It returns a tree that the UI renders
 * as Vue nodes, so raw HTML in a reply always shows as text and never runs.
 */

export type ChatInline
  = | { type: 'text', text: string }
    | { type: 'code', text: string }
    | { type: 'strong' | 'em', children: ChatInline[] }
    | { type: 'link', href: string, children: ChatInline[] }

export type ChatBlock
  = | { type: 'paragraph' | 'quote', children: ChatInline[] }
    | { type: 'heading', level: number, children: ChatInline[] }
    | { type: 'list', ordered: boolean, start?: number, items: ChatInline[][] }
    | { type: 'code', lang: string, text: string }
    | { type: 'rule' }

const CODE = /^`([^`\n]+)`/
const LINK = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/
const STRONG = /^(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\1/
const EM_STAR = /^\*(?=[^\s*])([^*\n]+?)(?<=\S)\*/
const EM_UNDERSCORE = /^_(?=[^\s_])([^_\n]+?)(?<=\S)_(?![\p{L}\p{N}])/u
const WORD_CHAR = /[\p{L}\p{N}]/u

function matchAt(text: string, i: number): { node: ChatInline, length: number } | undefined {
  const rest = text.slice(i)
  let m: RegExpExecArray | null
  switch (text[i]) {
    case '`':
      if ((m = CODE.exec(rest))) return { node: { type: 'code', text: m[1]! }, length: m[0].length }
      return undefined
    case '[':
      if ((m = LINK.exec(rest))) return { node: { type: 'link', href: m[2]!, children: parseInline(m[1]!) }, length: m[0].length }
      return undefined
    case '*':
    case '_':
      if ((m = STRONG.exec(rest))) return { node: { type: 'strong', children: parseInline(m[2]!) }, length: m[0].length }
      if (text[i] === '*' && (m = EM_STAR.exec(rest))) return { node: { type: 'em', children: parseInline(m[1]!) }, length: m[0].length }
      // `snake_case_names` are not italics
      if (text[i] === '_' && !(i > 0 && WORD_CHAR.test(text[i - 1]!)) && (m = EM_UNDERSCORE.exec(rest))) {
        return { node: { type: 'em', children: parseInline(m[1]!) }, length: m[0].length }
      }
      return undefined
  }
  return undefined
}

export function parseInline(text: string): ChatInline[] {
  const out: ChatInline[] = []
  let plain = ''
  let i = 0
  while (i < text.length) {
    const found = '`[*_'.includes(text[i]!) ? matchAt(text, i) : undefined
    if (found) {
      if (plain) out.push({ type: 'text', text: plain })
      plain = ''
      out.push(found.node)
      i += found.length
    } else {
      plain += text[i]
      i++
    }
  }
  if (plain) out.push({ type: 'text', text: plain })
  return out
}

const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+-]*)/
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBERED = /^\s*(\d{1,9})[.)]\s+(.*)$/
const QUOTE = /^\s*>\s?(.*)$/

export function parseChatMarkdown(markdown: string): ChatBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: ChatBlock[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n')) })
    paragraph = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = FENCE.exec(line)
    if (fence) {
      flush()
      const close = new RegExp(`^\\s*${fence[1]![0] === '`' ? '`' : '~'}{${fence[1]!.length},}\\s*$`)
      const body: string[] = []
      while (++i < lines.length && !close.test(lines[i]!)) body.push(lines[i]!)
      blocks.push({ type: 'code', lang: fence[2] ?? '', text: body.join('\n') })
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      flush()
      blocks.push({ type: 'heading', level: heading[1]!.length, children: parseInline(heading[2]!) })
      continue
    }
    if (RULE.test(line)) {
      flush()
      blocks.push({ type: 'rule' })
      continue
    }
    const bullet = BULLET.exec(line)
    const numbered = bullet ? null : NUMBERED.exec(line)
    if (bullet || numbered) {
      flush()
      const ordered = !!numbered
      const items: string[] = [(bullet ?? numbered)![bullet ? 1 : 2]!]
      while (i + 1 < lines.length) {
        const next = lines[i + 1]!
        const item = ordered ? NUMBERED.exec(next) : BULLET.exec(next)
        if (item) items.push(item[ordered ? 2 : 1]!)
        // An indented line continues the item above (nested items are flattened)
        else if (/^\s+\S/.test(next) && !FENCE.test(next)) items[items.length - 1] += `\n${next.trim().replace(/^(?:[-*+]|\d{1,9}[.)])\s+/, '')}`
        else break
        i++
      }
      blocks.push({ type: 'list', ordered, ...(numbered && { start: Number(numbered[1]) }), items: items.map(parseInline) })
      continue
    }
    const quote = QUOTE.exec(line)
    if (quote) {
      flush()
      const body = [quote[1]!]
      let q: RegExpExecArray | null
      while (i + 1 < lines.length && (q = QUOTE.exec(lines[i + 1]!))) {
        body.push(q[1]!)
        i++
      }
      blocks.push({ type: 'quote', children: parseInline(body.join('\n')) })
      continue
    }
    paragraph.push(line)
  }
  flush()
  return blocks
}
