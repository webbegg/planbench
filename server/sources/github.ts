import { TIMEOUT_MS } from './http'
import { renderSource, type MetaEntry } from './markdown'
import { SourceError, type ResolvedSource, type SourceAdapter, type SourceContext } from './types'

const API = 'https://api.github.com'
const NAME = /^[\w.-]+$/
const TREE_CAP = 200
const COMMENTS_CAP = 30
const FILES_CAP = 100

export interface GithubTarget {
  owner: string
  repo: string
  kind: 'repo' | 'issue' | 'pr'
  number?: number
}

export function parseGithubUrl(url: URL): GithubTarget {
  const [owner, rawRepo, section, rawNumber] = url.pathname.split('/').filter(Boolean)
  const repo = rawRepo?.replace(/\.git$/, '')
  if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo)) {
    throw new SourceError('Expected a GitHub repository, issue or pull request URL', 400)
  }
  if (section === 'issues' || section === 'pull') {
    if (!rawNumber || !/^\d+$/.test(rawNumber)) throw new SourceError('Invalid GitHub issue or pull request number', 400)
    return { owner, repo, kind: section === 'pull' ? 'pr' : 'issue', number: Number(rawNumber) }
  }
  return { owner, repo, kind: 'repo' }
}

interface Label { name?: string }
interface User { login?: string }
interface Comment { user?: User | null, created_at?: string, body?: string | null }
interface Issue {
  title: string
  state: string
  body?: string | null
  user?: User | null
  labels?: (Label | string)[]
  created_at?: string
}
interface Pull extends Issue {
  merged?: boolean
  base?: { ref?: string }
  head?: { ref?: string }
}
interface Repo {
  full_name?: string
  description?: string | null
  default_branch: string
  language?: string | null
  topics?: string[]
}
interface PullFile { filename: string, status: string, additions: number, deletions: number }
interface TreeEntry { path: string, type: string }

function client(ctx: SourceContext) {
  async function request(path: string, accept = 'application/vnd.github+json') {
    const headers: Record<string, string> = {
      'Accept': accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'artifactos'
    }
    if (ctx.config.githubToken) headers.Authorization = `Bearer ${ctx.config.githubToken}`
    let res: Response
    try {
      res = await ctx.fetch(`${API}${path}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch {
      throw new SourceError('GitHub request failed', 502)
    }
    if (res.status === 404) throw new SourceError('GitHub resource not found or private (set GITHUB_TOKEN)', 404)
    if (res.status === 403 || res.status === 429) {
      throw new SourceError('GitHub API rate limit reached or access denied (set GITHUB_TOKEN or retry later)', 429)
    }
    if (!res.ok) throw new SourceError(`GitHub API returned HTTP ${res.status}`, 502)
    return res
  }
  return {
    json: async <T>(path: string) => (await request(path)).json() as Promise<T>,
    text: async (path: string, accept: string) => (await request(path, accept)).text(),
    /** Optional parts (README, tree) must not fail the whole snapshot. */
    optional: async <T>(fn: () => Promise<T>) => fn().catch((error) => {
      if (error instanceof SourceError && error.status === 404) return undefined
      throw error
    })
  }
}

const day = (iso?: string) => iso?.slice(0, 10)
const labelNames = (labels: Issue['labels'] = []) =>
  labels.map(l => (typeof l === 'string' ? l : l.name)).filter((n): n is string => !!n)

function renderComments(comments: Comment[]) {
  if (!comments.length) return ''
  const items = comments.map(c => `### ${c.user?.login ?? 'unknown'} · ${day(c.created_at) ?? ''}\n\n${c.body?.trim() ?? ''}`)
  return `## Comments\n\n${items.join('\n\n')}`
}

async function resolveRepo(target: GithubTarget, url: URL, gh: ReturnType<typeof client>): Promise<ResolvedSource> {
  const base = `/repos/${target.owner}/${target.repo}`
  const repo = await gh.json<Repo>(base)
  const [readme, tree] = await Promise.all([
    gh.optional(() => gh.text(`${base}/readme`, 'application/vnd.github.raw+json')),
    gh.optional(() => gh.json<{ tree?: TreeEntry[] }>(`${base}/git/trees/${encodeURIComponent(repo.default_branch)}`))
  ])
  const title = repo.full_name ?? `${target.owner}/${target.repo}`
  const entries = (tree?.tree ?? []).slice(0, TREE_CAP).map(e => `- ${e.path}${e.type === 'tree' ? '/' : ''}`)
  const body = [
    entries.length ? `## Top-level files\n\n${entries.join('\n')}` : '',
    readme?.trim() ? `## README\n\n${readme.trim()}` : ''
  ].filter(Boolean).join('\n\n')
  const meta: MetaEntry[] = [
    ['URL', url.href],
    ['Description', repo.description],
    ['Default branch', repo.default_branch],
    ['Language', repo.language],
    ['Topics', repo.topics]
  ]
  return {
    type: 'github',
    url: url.href,
    title,
    markdown: renderSource(title, meta, body),
    meta: { owner: target.owner, repo: target.repo, kind: 'repo' }
  }
}

async function resolveIssueOrPull(target: GithubTarget, url: URL, gh: ReturnType<typeof client>): Promise<ResolvedSource> {
  const base = `/repos/${target.owner}/${target.repo}`
  const n = target.number!
  const isPr = target.kind === 'pr'
  const [item, comments, files] = await Promise.all([
    gh.json<Pull>(isPr ? `${base}/pulls/${n}` : `${base}/issues/${n}`),
    gh.json<Comment[]>(`${base}/issues/${n}/comments?per_page=${COMMENTS_CAP}`),
    isPr ? gh.json<PullFile[]>(`${base}/pulls/${n}/files?per_page=${FILES_CAP}`) : Promise.resolve(undefined)
  ])
  const state = isPr && item.merged ? 'merged' : item.state
  const labels = labelNames(item.labels)
  const title = `${target.owner}/${target.repo}#${n}: ${item.title}`
  const meta: MetaEntry[] = [
    ['URL', url.href],
    ['Kind', isPr ? 'pull request' : 'issue'],
    ['State', state],
    ['Author', item.user?.login],
    ['Created', day(item.created_at)],
    ['Labels', labels],
    ...(isPr && item.head?.ref && item.base?.ref ? [['Branch', `${item.head.ref} → ${item.base.ref}`] as MetaEntry] : [])
  ]
  const fileTable = files?.length
    ? ['## Changed files', '', '| File | Status | Added | Removed |', '|---|---|---|---|',
        ...files.slice(0, FILES_CAP).map(f => `| ${f.filename} | ${f.status} | +${f.additions} | -${f.deletions} |`)].join('\n')
    : ''
  const body = [item.body?.trim() ?? '', fileTable, renderComments(comments.slice(0, COMMENTS_CAP))].filter(Boolean).join('\n\n')
  return {
    type: 'github',
    url: url.href,
    title,
    markdown: renderSource(title, meta, body),
    meta: { owner: target.owner, repo: target.repo, kind: target.kind, number: n, state, labels }
  }
}

export const githubAdapter: SourceAdapter = {
  type: 'github',
  match: url => url.hostname === 'github.com' || url.hostname === 'www.github.com',
  async resolve(url, ctx) {
    const target = parseGithubUrl(url)
    const gh = client(ctx)
    return target.kind === 'repo' ? resolveRepo(target, url, gh) : resolveIssueOrPull(target, url, gh)
  }
}
