import { afterEach, describe, expect, test } from 'bun:test'

import {
  forwardedClientIp,
  getPublicOrigin,
  isSameOriginMutation
} from './proxyHelpers'

const originalAppUrl = process.env.APP_URL

afterEach(() => {
  if (originalAppUrl === undefined) delete process.env.APP_URL
  else process.env.APP_URL = originalAppUrl
})

describe('forwardedClientIp', () => {
  test('prefers CF-Connecting-IP over X-Forwarded-For and X-Real-IP', () => {
    const req = new Request('http://127.0.0.1:3000/api/auth/login', {
      headers: {
        'cf-connecting-ip': '203.0.113.10',
        'x-forwarded-for': '198.51.100.1',
        'x-real-ip': '192.0.2.5'
      }
    })
    expect(forwardedClientIp(req)).toBe('203.0.113.10')
  })

  test('falls back from X-Forwarded-For to X-Real-IP', () => {
    const req = new Request('http://127.0.0.1:3000/api/auth/login', {
      headers: { 'x-real-ip': '192.0.2.5' }
    })
    expect(forwardedClientIp(req)).toBe('192.0.2.5')
  })
})

describe('getPublicOrigin & isSameOriginMutation behind Nginx HTTPS', () => {
  test('accepts HTTPS Origin when TLS terminates at Nginx reverse proxy', () => {
    const req = new Request('http://127.0.0.1:3000/api/giapha/persons', {
      method: 'POST',
      headers: {
        host: 'giapha.example.com',
        'x-forwarded-host': 'giapha.example.com',
        'x-forwarded-proto': 'https',
        origin: 'https://giapha.example.com'
      }
    })
    expect(getPublicOrigin(req)).toBe('https://giapha.example.com')
    expect(isSameOriginMutation(req)).toBe(true)
  })

  test('accepts Origin matching APP_URL even if proxy headers omit X-Forwarded-Proto', () => {
    process.env.APP_URL = 'https://giapha.example.com'
    const req = new Request('http://127.0.0.1:3000/api/giapha/persons', {
      method: 'POST',
      headers: {
        origin: 'https://giapha.example.com'
      }
    })
    expect(isSameOriginMutation(req)).toBe(true)
  })

  test('rejects cross-origin POST even behind reverse proxy', () => {
    process.env.APP_URL = 'https://giapha.example.com'
    const req = new Request('http://127.0.0.1:3000/api/giapha/persons', {
      method: 'POST',
      headers: {
        host: 'giapha.example.com',
        'x-forwarded-proto': 'https',
        origin: 'https://evil.example.com'
      }
    })
    expect(isSameOriginMutation(req)).toBe(false)
  })

  test('rejects cross-site Sec-Fetch-Site when Origin/Referer are absent', () => {
    const req = new Request('http://localhost:3000/api/auth/logout', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' }
    })
    expect(isSameOriginMutation(req)).toBe(false)
  })
})
