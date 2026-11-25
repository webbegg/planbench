export type MetaEntry = [label: string, value: unknown]

function formatValue(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.length ? value.map(String).join(', ') : undefined
  return String(value)
}

/** `# <title>`, a short metadata list (empty values skipped), then the body. */
export function renderSource(title: string, meta: MetaEntry[], body: string) {
  const lines = meta
    .map(([label, value]) => [label, formatValue(value)] as const)
    .filter(([, value]) => value !== undefined)
    .map(([label, value]) => `- **${label}:** ${value}`)
  const parts = [`# ${title}`]
  if (lines.length) parts.push(lines.join('\n'))
  if (body.trim()) parts.push(body.trim())
  return `${parts.join('\n\n')}\n`
}
