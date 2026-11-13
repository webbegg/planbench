/**
 * Custom header every mutating /api request must carry.
 * Browsers cannot attach custom headers to cross-origin requests without a CORS
 * preflight (which the server never approves), so its presence proves same-origin.
 */
export const CSRF_HEADER = 'x-artifactos-request'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export interface CsrfCheckInput {
  method: string
  path: string
  host?: string
  origin?: string
  header?: string
}

/** Returns a rejection reason, or undefined when the request is allowed. */
export function csrfRejection({ method, path, host, origin, header }: CsrfCheckInput): string | undefined {
  if (!path.startsWith('/api/') || SAFE_METHODS.has(method.toUpperCase())) return
  if (header !== '1') return 'missing CSRF header'
  if (origin) {
    let originHost: string
    try {
      originHost = new URL(origin).host
    } catch {
      return 'invalid origin'
    }
    if (originHost !== host) return 'cross-origin request'
  }
}
