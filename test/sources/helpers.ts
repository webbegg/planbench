import { readFileSync } from 'node:fs'
import type { SourceContext } from '../../server/sources/types'

export function fixture(name: string) {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8')
}

export interface Call { url: string, init?: RequestInit }

type Route = (url: string, init?: RequestInit) => Response | undefined

/** Fake fetch: the first route that returns a Response wins; otherwise 404. Records every call. */
export function fakeFetch(...routes: Route[]) {
  const calls: Call[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init })
    for (const route of routes) {
      const res = route(url, init)
      if (res) return res
    }
    return new Response('not found', { status: 404 })
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

export function ctx(fetch: typeof globalThis.fetch, config: SourceContext['config'] = {}): SourceContext {
  return { fetch, config }
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

export function header(init: RequestInit | undefined, name: string) {
  return new Headers(init?.headers).get(name)
}
