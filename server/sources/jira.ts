import { adfToMarkdown, type AdfNode } from './adf'
import { TIMEOUT_MS } from './http'
import { renderSource, type MetaEntry } from './markdown'
import { SourceError, type SourceAdapter } from './types'

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/
const FIELDS = 'summary,description,status,issuetype,priority,assignee,reporter,labels,components,parent,subtasks,issuelinks,comment'
const COMMENTS_CAP = 20

export function jiraIssueKey(url: URL): string | undefined {
  if (!url.hostname.endsWith('.atlassian.net')) return undefined
  const fromPath = /\/browse\/([^/?#]+)/.exec(url.pathname)?.[1]
  const key = fromPath ?? url.searchParams.get('selectedIssue') ?? undefined
  return key && KEY.test(key) ? key : undefined
}

interface Named { name?: string }
interface Person { displayName?: string }
interface IssueRef { key: string, fields?: { summary?: string, status?: Named } }
interface JiraIssue {
  key: string
  fields: {
    summary?: string
    description?: AdfNode | null
    status?: Named
    issuetype?: Named
    priority?: Named | null
    assignee?: Person | null
    reporter?: Person | null
    labels?: string[]
    components?: Named[]
    parent?: IssueRef
    subtasks?: IssueRef[]
    issuelinks?: {
      type?: { inward?: string, outward?: string }
      inwardIssue?: IssueRef
      outwardIssue?: IssueRef
    }[]
    comment?: { comments?: { author?: Person, created?: string, body?: AdfNode }[] }
  }
}

/** Host of `NUXT_JIRA_SITE`, accepting `acme.atlassian.net` or a full URL. */
function siteHost(site: string | undefined) {
  if (!site) return undefined
  try {
    return new URL(/^https?:\/\//i.test(site) ? site : `https://${site}`).host.toLowerCase()
  } catch {
    return undefined
  }
}

const ref = (issue: IssueRef) => [issue.key, issue.fields?.summary].filter(Boolean).join(' ')

export const jiraAdapter: SourceAdapter = {
  type: 'jira',
  match: url => jiraIssueKey(url) !== undefined,
  async resolve(url, ctx) {
    const key = jiraIssueKey(url)!
    const { email, apiToken, site } = ctx.config.jira ?? {}
    if (!email || !apiToken) {
      throw new SourceError('Jira credentials missing: set NUXT_JIRA_EMAIL and NUXT_JIRA_API_TOKEN', 400)
    }
    const allowed = siteHost(site)
    if (allowed && allowed !== url.host.toLowerCase()) {
      throw new SourceError(`Jira URL host ${url.host} does not match NUXT_JIRA_SITE (${allowed})`, 400)
    }
    const endpoint = `https://${url.host}/rest/api/3/issue/${encodeURIComponent(key)}?fields=${FIELDS}`
    let res: Response
    try {
      res = await ctx.fetch(endpoint, {
        headers: {
          Authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`,
          Accept: 'application/json'
        },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
    } catch {
      throw new SourceError('Jira request failed', 502)
    }
    if (res.status === 401 || res.status === 403) {
      throw new SourceError('Jira rejected the credentials (check NUXT_JIRA_EMAIL and NUXT_JIRA_API_TOKEN)', 401)
    }
    if (res.status === 404) throw new SourceError(`Jira issue ${key} not found or not visible to this account`, 404)
    if (res.status === 429) throw new SourceError('Jira rate limit reached, retry later', 429)
    if (!res.ok) throw new SourceError(`Jira API returned HTTP ${res.status}`, 502)

    const issue = await res.json() as JiraIssue
    const f = issue.fields
    const title = `${issue.key}: ${f.summary ?? ''}`.trim()
    const labels = f.labels ?? []
    const links = (f.issuelinks ?? []).map((link) => {
      if (link.outwardIssue) return `${link.type?.outward ?? 'links to'} ${ref(link.outwardIssue)}`
      if (link.inwardIssue) return `${link.type?.inward ?? 'linked from'} ${ref(link.inwardIssue)}`
      return ''
    }).filter(Boolean)
    const subtasks = (f.subtasks ?? []).map(s => `${ref(s)}${s.fields?.status?.name ? ` (${s.fields.status.name})` : ''}`)
    const comments = (f.comment?.comments ?? []).slice(-COMMENTS_CAP)

    const meta: MetaEntry[] = [
      ['URL', url.href],
      ['Status', f.status?.name],
      ['Type', f.issuetype?.name],
      ['Priority', f.priority?.name],
      ['Assignee', f.assignee?.displayName],
      ['Reporter', f.reporter?.displayName],
      ['Labels', labels],
      ['Components', (f.components ?? []).map(c => c.name).filter(Boolean)],
      ['Parent', f.parent ? ref(f.parent) : undefined]
    ]
    const body = [
      f.description ? `## Description\n\n${adfToMarkdown(f.description)}` : '',
      subtasks.length ? `## Subtasks\n\n${subtasks.map(s => `- ${s}`).join('\n')}` : '',
      links.length ? `## Links\n\n${links.map(l => `- ${l}`).join('\n')}` : '',
      comments.length
        ? `## Comments\n\n${comments.map(c => `### ${c.author?.displayName ?? 'unknown'} · ${c.created?.slice(0, 10) ?? ''}\n\n${adfToMarkdown(c.body)}`).join('\n\n')}`
        : ''
    ].filter(Boolean).join('\n\n')

    return {
      type: 'jira',
      url: url.href,
      title,
      markdown: renderSource(title, meta, body),
      meta: {
        key: issue.key,
        site: url.host,
        status: f.status?.name,
        type: f.issuetype?.name,
        priority: f.priority?.name,
        assignee: f.assignee?.displayName,
        labels,
        parent: f.parent?.key
      }
    }
  }
}
