import { describe, expect, it } from 'vitest'
import { csrfRejection } from '#shared/utils/csrf'

const base = { path: '/api/notebooks', host: 'localhost:3000' }

describe('csrfRejection', () => {
  it('allows safe methods without the header', () => {
    expect(csrfRejection({ ...base, method: 'GET' })).toBeUndefined()
  })

  it('ignores non-api paths', () => {
    expect(csrfRejection({ ...base, path: '/notebooks/1', method: 'POST' })).toBeUndefined()
  })

  it('rejects mutations without the header', () => {
    expect(csrfRejection({ ...base, method: 'POST' })).toBe('missing CSRF header')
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
})
