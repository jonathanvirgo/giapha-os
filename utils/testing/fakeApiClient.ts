import { GiaphaApiClient } from '@/lib/api/http'

export interface FakeApiRequest {
  method: string
  path: string
  query: URLSearchParams
  body: unknown
  formData?: FormData
  headers: Headers
}

export interface FakeApiResponse {
  status?: number
  body?: unknown
}

export type FakeApiHandler = (
  req: FakeApiRequest
) => FakeApiResponse | Promise<FakeApiResponse>

const BASE = 'http://giapha.test/api/v1/giapha'

/**
 * Real GiaphaApiClient backed by an in-memory fetch stub.
 * Records every request (method, normalized path, query params, JSON/FormData body)
 * and exercises real request/response/ApiError handling.
 */
export function fakeApiClient(
  handler: FakeApiHandler = () => ({ status: 200, body: {} })
) {
  const calls: FakeApiRequest[] = []

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    const url = new URL(rawUrl)
    const path = url.pathname.replace(/^\/api\/v1\/giapha/, '') || '/'
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers = new Headers(init?.headers)

    let body: unknown = undefined
    let formData: FormData | undefined = undefined
    if (init?.body instanceof FormData) {
      formData = init.body
    } else if (typeof init?.body === 'string' && init.body.length > 0) {
      try {
        body = JSON.parse(init.body)
      } catch {
        body = init.body
      }
    }

    const req: FakeApiRequest = {
      method,
      path,
      query: url.searchParams,
      body,
      formData,
      headers
    }
    calls.push(req)

    const res = await handler(req)
    const status = res.status ?? 200
    const json = res.body === undefined ? '' : JSON.stringify(res.body)
    return new Response(json, {
      status,
      headers: { 'Content-Type': 'application/json' }
    })
  }) as unknown as typeof fetch

  const client = new GiaphaApiClient({ baseUrl: BASE, fetchImpl })
  return { client, calls }
}

