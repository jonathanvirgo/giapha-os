import { describe, expect, test } from 'bun:test'

import { GET } from './route'

const callback = async (query: string) => {
  const res = await GET(
    new Request(`https://giapha.example/auth/callback${query}`)
  )
  return res.headers.get('location')
}

describe('/auth/callback', () => {
  test('opens the shared page after callback', async () => {
    const next = encodeURIComponent('/dashboard/members/abc-123?tab=info')
    expect(await callback(`?next=${next}`)).toBe(
      'https://giapha.example/dashboard/members/abc-123?tab=info'
    )
  })

  test('goes to /dashboard without next', async () => {
    expect(await callback('')).toBe('https://giapha.example/dashboard')
  })

  test('ignores next pointing off the site', async () => {
    for (const next of ['//evil.com', 'https://evil.com/dashboard', '/login']) {
      expect(await callback(`?next=${encodeURIComponent(next)}`)).toBe(
        'https://giapha.example/dashboard'
      )
    }
  })

  test('redirects recovery callbacks to reset-password with token', async () => {
    expect(await callback('?type=recovery&token=tok123')).toBe(
      'https://giapha.example/auth/reset-password?token=tok123'
    )
    expect(await callback('?type=recovery')).toBe(
      'https://giapha.example/auth/reset-password'
    )
  })
})
