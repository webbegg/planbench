import { SourceError, type SourceContext } from './types'

export const MAX_BYTES = 5 * 1024 * 1024
export const TIMEOUT_MS = 15_000

/** GET a public resource with a timeout; network failures and non-2xx become SourceError. */
export async function fetchPage(url: URL, ctx: SourceContext, accept: string): Promise<Response> {
  let res: Response
  try {
    res = await ctx.fetch(url.href, {
      headers: { 'Accept': accept, 'User-Agent': 'artifactos' },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'failed'
    throw new SourceError(`Fetching ${url.href} ${reason}`, 502)
  }
  if (!res.ok) throw new SourceError(`Fetching ${url.href} returned HTTP ${res.status}`, 502)
  return res
}

/** Reads the body, aborting once it exceeds `maxBytes`. */
export async function readCapped(res: Response, maxBytes = MAX_BYTES): Promise<Uint8Array> {
  const tooLarge = () => new SourceError(`Resource is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`, 413)
  if (Number(res.headers.get('content-length')) > maxBytes) throw tooLarge()
  if (!res.body) return new Uint8Array(await res.arrayBuffer())
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw tooLarge()
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}
