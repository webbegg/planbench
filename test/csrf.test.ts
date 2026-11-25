import { describe, expect, it } from 'vitest'
import { csrfRejection } from '#shared/utils/csrf'

const base = { path: '/api/notebooks', host: 'localhost:3000' }

describe('csrfRejection', () => {
  it('allows safe methods without the header', () => {
    expect(csrfRejection({ ...base, method: 'GET' })).toBeUndefined()
  })

  it('rejects mutations without the header', () => {
    expect(csrfRejection({ ...base, method: 'POST' })).toBe('missing CSRF header')
  })

  it('requires the header for mutations outside /api too', () => {
    expect(csrfRejection({ ...base, path: '/images/upload', method: 'POST' })).toBe('missing CSRF header')
  })

  it('treats unknown methods as mutating', () => {
    expect(csrfRejection({ ...base, method: 'PROPFIND' })).toBe('missing CSRF header')
  })

  it('rejects mutations with a query string or trailing slash and no header', () => {
    for (const path of ['/api/x?a=b', '/api/x/']) {
      expect(csrfRejection({ ...base, path, method: 'POST' })).toBe('missing CSRF header')
    }
  })

  it('rejects mutations from another origin even with the header', () => {
    expect(csrfRejection({ ...base, method: 'PUT', header: '1', origin: 'https://evil.example' })).toBe('cross-origin request')
  })

  it('rejects an unparsable origin', () => {
    expect(csrfRejection({ ...base, method: 'DELETE', header: '1', origin: 'null' })).toBe('invalid origin')
  })

  it('allows same-origin mutations with the header', () => {
    expect(csrfRejection({ ...base, method: 'POST', header: '1', origin: 'http://localhost:3000' })).toBeUndefined()
  })

  it('rejects a rebinding host even when Origin matches Host', () => {
    expect(csrfRejection({
      method: 'POST', path: '/api/x', header: '1',
      host: 'evil.example:3000', origin: 'http://evil.example:3000'
    })).toBe('host not allowed')
  })

  it('rejects a non-allowlisted host on safe methods too', () => {
    expect(csrfRejection({ method: 'GET', path: '/api/x', host: 'evil.example:3000' })).toBe('host not allowed')
  })

  it('rejects a missing host', () => {
    expect(csrfRejection({ method: 'GET', path: '/api/x' })).toBe('host not allowed')
  })

  it('allows loopback hosts', () => {
    for (const host of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000', 'localhost']) {
      expect(csrfRejection({ method: 'POST', path: '/api/x', header: '1', host, origin: `http://${host}` })).toBeUndefined()
    }
  })

  it('accepts the default port omitted from Origin', () => {
    expect(csrfRejection({ method: 'POST', path: '/api/x', header: '1', host: 'localhost:80', origin: 'http://localhost' })).toBeUndefined()
  })

  it('allows extra configured hosts', () => {
    expect(csrfRejection({
      method: 'POST', path: '/api/x', header: '1',
      host: 'artifactos.internal:3000', origin: 'http://artifactos.internal:3000',
      extraAllowedHosts: ['artifactos.internal']
    })).toBeUndefined()
  })
})
