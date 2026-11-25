/** Minimal Atlassian Document Format node (Jira REST v3 rich-text fields). */
export interface AdfNode {
  type: string
  text?: string
  attrs?: Record<string, unknown>
  marks?: { type: string, attrs?: Record<string, unknown> }[]
  content?: AdfNode[]
  version?: number
}

const str = (value: unknown) => (typeof value === 'string' ? value : '')

function applyMarks(text: string, marks: AdfNode['marks'] = []) {
  const has = (type: string) => marks.find(m => m.type === type)
  let out = text
  if (has('code')) out = `\`${out}\``
  if (has('em')) out = `*${out}*`
  if (has('strong')) out = `**${out}**`
  if (has('strike')) out = `~~${out}~~`
  const link = has('link')
  if (link && str(link.attrs?.href)) out = `[${out}](${str(link.attrs?.href)})`
  return out
}

function inline(nodes: AdfNode[] = []): string {
  return nodes.map((node) => {
    switch (node.type) {
      case 'text': return applyMarks(node.text ?? '', node.marks)
      case 'hardBreak': return '  \n'
      case 'mention': return str(node.attrs?.text) || `@${str(node.attrs?.id)}`
      case 'emoji': return str(node.attrs?.text) || str(node.attrs?.shortName)
      case 'status': return str(node.attrs?.text)
      case 'date': {
        const ts = Number(node.attrs?.timestamp)
        return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : ''
      }
      case 'inlineCard': return str(node.attrs?.url) ? `<${str(node.attrs?.url)}>` : ''
      default: return inline(node.content)
    }
  }).join('')
}

const plain = (nodes: AdfNode[] = []): string => nodes.map(n => n.text ?? plain(n.content)).join('')

const indent = (text: string, pad: string) => text.split('\n').map((line, i) => (i === 0 || !line ? line : pad + line)).join('\n')
const quote = (text: string) => text.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n')

function list(node: AdfNode, ordered: boolean) {
  const start = Number(node.attrs?.order) || 1
  return (node.content ?? []).map((item, i) => {
    const marker = ordered ? `${start + i}. ` : '- '
    const body = (item.content ?? []).map(child => block(child)).filter(Boolean).join('\n')
    return marker + indent(body, ' '.repeat(marker.length))
  }).join('\n')
}

function table(node: AdfNode) {
  const rows = (node.content ?? []).map(row =>
    (row.content ?? []).map(cell =>
      (cell.content ?? []).map(child => block(child)).filter(Boolean).join(' ').replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim()
    )
  )
  if (!rows.length) return ''
  const width = Math.max(...rows.map(r => r.length))
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`
  const [head, ...rest] = rows
  return [line(head!), line(Array.from({ length: width }, () => '---')), ...rest.map(line)].join('\n')
}

function blocks(nodes: AdfNode[] = []) {
  return nodes.map(block).filter(Boolean).join('\n\n')
}

function block(node: AdfNode): string {
  switch (node.type) {
    case 'doc': return blocks(node.content)
    case 'paragraph': return inline(node.content)
    case 'heading': {
      const level = Math.min(Math.max(Number(node.attrs?.level) || 1, 1), 6)
      return `${'#'.repeat(level)} ${inline(node.content)}`
    }
    case 'bulletList': return list(node, false)
    case 'orderedList': return list(node, true)
    case 'listItem': return blocks(node.content)
    case 'codeBlock': return `\`\`\`${str(node.attrs?.language)}\n${plain(node.content)}\n\`\`\``
    case 'blockquote': return quote(blocks(node.content))
    case 'panel': {
      const kind = str(node.attrs?.panelType)
      const label = kind ? `**${kind[0]!.toUpperCase()}${kind.slice(1)}:** ` : ''
      return quote(label + blocks(node.content))
    }
    case 'rule': return '---'
    case 'blockCard':
    case 'embedCard': return str(node.attrs?.url) ? `<${str(node.attrs?.url)}>` : ''
    case 'table': return table(node)
    case 'text':
    case 'hardBreak':
    case 'mention':
    case 'emoji':
    case 'status':
    case 'date':
    case 'inlineCard': return inline([node])
    default: return blocks(node.content)
  }
}

/** Converts an ADF document (or any ADF node) to GitHub-flavored markdown. */
export function adfToMarkdown(node: AdfNode | null | undefined): string {
  if (!node || typeof node !== 'object') return ''
  return block(node).trim()
}
