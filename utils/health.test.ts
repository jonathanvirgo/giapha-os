import { describe, expect, test } from 'bun:test'

import { checkHealth } from '@/utils/health'

function fetchReturning(
  result: { status: number; body: unknown } | Error
): typeof fetch {
  return (async () => {
    if (result instanceof Error) throw result
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { 'Content-Type': 'application/json' }
    })
  }) as unknown as typeof fetch
}

describe('checkHealth', () => {
  test('ok when the Go API health endpoint reports ok', async () => {
    expect(
      await checkHealth(
        'https://api.example.com',
        fetchReturning({
          status: 200,
          body: { status: 'ok', database: 'ok', schemaReady: true }
        })
      )
    ).toEqual({
      status: 'ok',
      database: 'ok'
    })
  })

  test('error when the Go API reports a database error or non-200 status', async () => {
    expect(
      await checkHealth(
        'https://api.example.com',
        fetchReturning({
          status: 503,
          body: { status: 'error', database: 'error' }
        })
      )
    ).toEqual({ status: 'error', database: 'error' })

    expect(
      await checkHealth(
        'https://api.example.com',
        fetchReturning(new Error('fetch failed'))
      )
    ).toEqual({ status: 'error', database: 'error' })
  })

  test('error without GIAPHA_API_URL configured', async () => {
    expect(await checkHealth(null)).toEqual({
      status: 'error',
      database: 'error'
    })
  })
})
