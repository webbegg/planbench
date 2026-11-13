import { describe, expect, it } from 'vitest'
import { parseGithubUrl } from '../../server/sources/github'
import { resolveUrl } from '../../server/sources'
import { SourceError } from '../../server/sources/types'
import { ctx, fakeFetch, header, json } from './helpers'

const API = 'https://api.github.com'

describe('parseGithubUrl', () => {
  it.each([
    ['https://github.com/acme/shop', { owner: 'acme', repo: 'shop', kind: 'repo' }],
    ['https://github.com/acme/shop.git', { owner: 'acme', repo: 'shop', kind: 'repo' }],
    ['https://github.com/acme/shop/tree/main/src', { owner: 'acme', repo: 'shop', kind: 'repo' }],
    ['https://github.com/acme/shop/issues/42', { owner: 'acme', repo: 'shop', kind: 'issue', number: 42 }],
    ['https://github.com/acme/shop/pull/7/files', { owner: 'acme', repo: 'shop', kind: 'pr', number: 7 }]
  ])('%s', (href, expected) => {
    expect(parseGithubUrl(new URL(href))).toEqual(expected)
  })

  it.each(['https://github.com/acme', 'https://github.com/', 'https://github.com/acme/shop/issues/abc'])('rejects %s', (href) => {
    expect(() => parseGithubUrl(new URL(href))).toThrow(SourceError)
  })
})

const repoRoutes = [
  (url: string) => url === `${API}/repos/acme/shop` ? json({ full_name: 'acme/shop', description: 'Storefront', default_branch: 'main', language: 'TypeScript', topics: ['shop', 'nuxt'], html_url: 'https://github.com/acme/shop' }) : undefined,
  (url: string) => url === `${API}/repos/acme/shop/readme` ? new Response('# Shop\n\nRun `pnpm dev`.') : undefined,
  (url: string) => url === `${API}/repos/acme/shop/git/trees/main` ? json({ tree: [{ path: 'src', type: 'tree' }, { path: 'package.json', type: 'blob' }] }) : undefined
]

describe('github adapter', () => {
  it('snapshots a repo: metadata, README and top-level tree', async () => {
    const { fetch, calls } = fakeFetch(...repoRoutes)
    const source = await resolveUrl('https://github.com/acme/shop', ctx(fetch))

    expect(source).toMatchObject({ type: 'github', url: 'https://github.com/acme/shop', title: 'acme/shop', meta: { owner: 'acme', repo: 'shop', kind: 'repo' } })
    expect(source.markdown.startsWith('# acme/shop\n\n')).toBe(true)
    expect(source.markdown).toContain('- **Description:** Storefront')
    expect(source.markdown).toContain('- **Default branch:** main')
    expect(source.markdown).toContain('- **Topics:** shop, nuxt')
    expect(source.markdown).toContain('Run `pnpm dev`.')
    expect(source.markdown).toContain('- src/')
    expect(source.markdown).toContain('- package.json')

    const readme = calls.find(c => c.url.endsWith('/readme'))!
    expect(header(readme.init, 'accept')).toBe('application/vnd.github.raw+json')
    const repo = calls.find(c => c.url === `${API}/repos/acme/shop`)!
    expect(header(repo.init, 'accept')).toBe('application/vnd.github+json')
    expect(header(repo.init, 'x-github-api-version')).toBe('2022-11-28')
    expect(calls.every(c => header(c.init, 'authorization') === null)).toBe(true)
  })

  it('sends the token only when configured', async () => {
    const { fetch, calls } = fakeFetch(...repoRoutes)
    await resolveUrl('https://github.com/acme/shop', ctx(fetch, { githubToken: 'ghp_secret' }))
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every(c => header(c.init, 'authorization') === 'Bearer ghp_secret')).toBe(true)
  })

  it('snapshots an issue with comments', async () => {
    const { fetch, calls } = fakeFetch(
      url => url === `${API}/repos/acme/shop/issues/42` ? json({ title: 'Apple Pay fails', state: 'open', body: 'Steps to reproduce', user: { login: 'ana' }, labels: [{ name: 'bug' }, 'p1'], html_url: 'https://github.com/acme/shop/issues/42', created_at: '2026-01-02T00:00:00Z' }) : undefined,
      url => url.startsWith(`${API}/repos/acme/shop/issues/42/comments`) ? json([{ user: { login: 'bob' }, created_at: '2026-01-03T10:00:00Z', body: 'Confirmed on iOS' }]) : undefined
    )
    const source = await resolveUrl('https://github.com/acme/shop/issues/42', ctx(fetch))

    expect(source.title).toBe('acme/shop#42: Apple Pay fails')
    expect(source.meta).toEqual({ owner: 'acme', repo: 'shop', kind: 'issue', number: 42, state: 'open', labels: ['bug', 'p1'] })
    expect(source.markdown).toContain('- **State:** open')
    expect(source.markdown).toContain('- **Labels:** bug, p1')
    expect(source.markdown).toContain('Steps to reproduce')
    expect(source.markdown).toContain('### bob · 2026-01-03')
    expect(source.markdown).toContain('Confirmed on iOS')
    expect(calls.find(c => c.url.includes('/comments'))!.url).toContain('per_page=30')
  })

  it('snapshots a PR with changed files and no patches', async () => {
    const { fetch, calls } = fakeFetch(
      url => url === `${API}/repos/acme/shop/pulls/7` ? json({ title: 'Add wallet', state: 'closed', merged: true, body: 'Adds wallet', user: { login: 'ana' }, labels: [], base: { ref: 'main' }, head: { ref: 'feat/wallet' } }) : undefined,
      url => url.startsWith(`${API}/repos/acme/shop/pulls/7/files`) ? json([{ filename: 'src/pay.ts', status: 'modified', additions: 10, deletions: 2, patch: '@@ SECRET-PATCH @@' }]) : undefined,
      url => url.startsWith(`${API}/repos/acme/shop/issues/7/comments`) ? json([]) : undefined
    )
    const source = await resolveUrl('https://github.com/acme/shop/pull/7', ctx(fetch))

    expect(source.title).toBe('acme/shop#7: Add wallet')
    expect(source.meta).toMatchObject({ kind: 'pr', number: 7, state: 'merged' })
    expect(source.markdown).toContain('- **Branch:** feat/wallet → main')
    expect(source.markdown).toContain('| src/pay.ts | modified | +10 | -2 |')
    expect(source.markdown).not.toContain('SECRET-PATCH')
    expect(calls.find(c => c.url.includes('/files'))!.url).toContain('per_page=100')
  })

  it('maps 404 to a not-found SourceError', async () => {
    const { fetch } = fakeFetch()
    const error = await resolveUrl('https://github.com/acme/private', ctx(fetch)).catch(e => e)
    expect(error).toBeInstanceOf(SourceError)
    expect(error).toMatchObject({ status: 404, message: 'GitHub resource not found or private (set GITHUB_TOKEN)' })
  })

  it.each([403, 429])('maps %i to a rate-limit SourceError', async (status) => {
    const { fetch } = fakeFetch(() => json({ message: 'API rate limit exceeded' }, status))
    const error = await resolveUrl('https://github.com/acme/shop', ctx(fetch)).catch(e => e)
    expect(error).toBeInstanceOf(SourceError)
    expect(error.status).toBe(429)
    expect(error.message).toMatch(/rate limit/i)
  })
})
