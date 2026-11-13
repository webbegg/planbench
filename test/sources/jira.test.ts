import { describe, expect, it } from 'vitest'
import { resolveUrl } from '../../server/sources'
import { jiraAdapter } from '../../server/sources/jira'
import { SourceError } from '../../server/sources/types'
import { ctx, fakeFetch, fixture, header } from './helpers'

const creds = { jira: { email: 'me@acme.dev', apiToken: 'tok' } }

describe('jira match', () => {
  it.each([
    ['https://acme.atlassian.net/browse/PAY-12', true],
    ['https://acme.atlassian.net/jira/software/projects/PAY/boards/1?selectedIssue=PAY-12', true],
    ['https://acme.atlassian.net/browse/not-a-key', false],
    ['https://acme.atlassian.net/wiki/spaces/ENG', false],
    ['https://atlassian.net.evil.com/browse/PAY-12', false],
    ['https://example.com/browse/PAY-12', false]
  ])('%s → %s', (href, expected) => {
    expect(jiraAdapter.match(new URL(href))).toBe(expected)
  })
})

describe('jira adapter', () => {
  it('requires credentials and names the env vars', async () => {
    const { fetch, calls } = fakeFetch()
    const error = await resolveUrl('https://acme.atlassian.net/browse/PAY-12', ctx(fetch)).catch(e => e)
    expect(error).toBeInstanceOf(SourceError)
    expect(error.status).toBe(400)
    expect(error.message).toContain('NUXT_JIRA_EMAIL')
    expect(error.message).toContain('NUXT_JIRA_API_TOKEN')
    expect(calls).toHaveLength(0)
  })

  it('fetches the issue with Basic auth and normalizes it', async () => {
    const { fetch, calls } = fakeFetch(url => url.startsWith('https://acme.atlassian.net/rest/api/3/issue/PAY-12?')
      ? new Response(fixture('jira-issue.json'), { headers: { 'content-type': 'application/json' } })
      : undefined)
    const source = await resolveUrl('https://acme.atlassian.net/browse/PAY-12', ctx(fetch, creds))

    expect(calls).toHaveLength(1)
    const call = new URL(calls[0]!.url)
    expect(call.searchParams.get('fields')).toBe('summary,description,status,issuetype,priority,assignee,reporter,labels,components,parent,subtasks,issuelinks,comment')
    expect(header(calls[0]!.init, 'authorization')).toBe(`Basic ${Buffer.from('me@acme.dev:tok').toString('base64')}`)
    expect(header(calls[0]!.init, 'accept')).toBe('application/json')

    expect(source).toMatchObject({
      type: 'jira',
      url: 'https://acme.atlassian.net/browse/PAY-12',
      title: 'PAY-12: Support Apple Pay at checkout',
      meta: { key: 'PAY-12', site: 'acme.atlassian.net', status: 'In Progress', type: 'Story', priority: 'High', assignee: 'Ana Pérez', labels: ['payments', 'mobile'], parent: 'PAY-1' }
    })
    const md = source.markdown
    expect(md.startsWith('# PAY-12: Support Apple Pay at checkout\n\n')).toBe(true)
    expect(md).toContain('- **Status:** In Progress')
    expect(md).toContain('- **Type:** Story')
    expect(md).toContain('- **Priority:** High')
    expect(md).toContain('- **Assignee:** Ana Pérez')
    expect(md).toContain('- **Labels:** payments, mobile')
    expect(md).toContain('- **Parent:** PAY-1 Wallets epic')
    expect(md).toContain('- PAY-13 iOS button (Done)')
    expect(md).toContain('- blocks PAY-20 Release 2.0')
    expect(md).toContain('- relates to OPS-3 PSP contract')
    expect(md).toContain('As a shopper I want **one-tap** payment.')
    expect(md).toContain('- Works on Safari')
    expect(md).toContain('### Bob Smith · 2026-02-01')
    expect(md).toContain('Starting today')
  })

  it('accepts the selectedIssue form and reports a missing issue', async () => {
    const { fetch, calls } = fakeFetch()
    const error = await resolveUrl('https://acme.atlassian.net/jira/software/projects/PAY/boards/1?selectedIssue=PAY-99', ctx(fetch, creds)).catch(e => e)
    expect(calls[0]!.url).toContain('/rest/api/3/issue/PAY-99?')
    expect(error).toBeInstanceOf(SourceError)
    expect(error.status).toBe(404)
  })

  it('only sends credentials to the configured site', async () => {
    const { fetch, calls } = fakeFetch()
    const config = { jira: { ...creds.jira, site: 'https://acme.atlassian.net' } }
    const error = await resolveUrl('https://other.atlassian.net/browse/PAY-12', ctx(fetch, config)).catch(e => e)
    expect(error).toBeInstanceOf(SourceError)
    expect(error.status).toBe(400)
    expect(error.message).toContain('NUXT_JIRA_SITE')
    expect(calls).toHaveLength(0)
  })

  it('maps 401 to a credentials error', async () => {
    const { fetch } = fakeFetch(() => new Response('', { status: 401 }))
    const error = await resolveUrl('https://acme.atlassian.net/browse/PAY-12', ctx(fetch, creds)).catch(e => e)
    expect(error).toBeInstanceOf(SourceError)
    expect(error.status).toBe(401)
  })
})
