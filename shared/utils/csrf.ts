/**
 * Custom header every mutating request must carry.
 * Browsers cannot attach custom headers to cross-origin requests without a CORS
 * preflight (which the server never approves), so its presence proves same-origin.
 */
export const CSRF_HEADER = 'x-artifactos-request'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Hosts the server answers to. Checking Host on every request defeats DNS rebinding,
 * where an attacker's domain resolves to 127.0.0.1 and becomes "same-origin" with us.
 */
export const DEFAULT_ALLOWED_HOSTS = ['localhost', '127.0.0.1', '[::1]']

export interface CsrfCheckInput {
  method: string
  path: string
  host?: string
  origin?: string
  header?: string
  extraAllowedHosts?: string[]
}

function hostnameOf(value: string, withScheme: boolean): string | undefined {
  try {
    return new URL(withScheme ? value : `http://${value}`).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

/** Returns a rejection reason, or undefined when the request is allowed. */
export function csrfRejection({ method, host, origin, header, extraAllowedHosts = [] }: CsrfCheckInput): string | undefined {
  const allowed = new Set([...DEFAULT_ALLOWED_HOSTS, ...extraAllowedHosts.map(h => h.toLowerCase())])

  const hostname = host ? hostnameOf(host, false) : undefined
  if (!hostname || !allowed.has(hostname)) return 'host not allowed'

  if (SAFE_METHODS.has(method.toUpperCase())) return
  if (header !== '1') return 'missing CSRF header'
  if (origin) {
    const originHostname = hostnameOf(origin, true)
    if (!originHostname) return 'invalid origin'
    if (originHostname !== hostname) return 'cross-origin request'
  }
}
