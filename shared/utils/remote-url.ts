/** Hosts whose repository *page* URLs (…/tree/main, …/-/blob/…) are turned into clone URLs. */
const PAGE_HOSTS = new Set(['github.com', 'gitlab.com', 'codeberg.org', 'bitbucket.org'])
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * Turns what people paste into a clone URL: `owner/repo` → `https://github.com/owner/repo.git`,
 * and a GitHub/GitLab/Codeberg/Bitbucket page URL → its repository's https clone URL.
 * Anything else is returned unchanged (trimmed) for `parseRemoteUrl` to accept or refuse.
 */
export function normalizeRemoteInput(input: string): string {
  const value = input.trim()
  const short = /^([^/\s:@]+)\/([^/\s:@]+)$/.exec(value)
  if (short && NAME.test(short[1]!) && NAME.test(short[2]!) && !value.startsWith('.')) {
    return `https://github.com/${short[1]}/${short[2]!.replace(/\.git$/, '')}.git`
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return value
  }
  if (url.protocol !== 'https:' || url.username || url.password || !PAGE_HOSTS.has(url.hostname)) return value
  let segments = url.pathname.split('/').filter(Boolean)
  if (url.hostname === 'gitlab.com') {
    const marker = segments.indexOf('-')
    if (marker !== -1) segments = segments.slice(0, marker)
  } else {
    segments = segments.slice(0, 2)
  }
  if (segments.length < 2 || !segments.every(s => NAME.test(s))) return value
  return `https://${url.hostname}/${segments.join('/').replace(/\.git$/, '')}.git`
}
