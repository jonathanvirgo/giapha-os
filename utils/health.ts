import type { FetchLike } from '@/lib/api/http'

export interface HealthResult {
  status: 'ok' | 'error'
  database: 'ok' | 'error'
}

export async function checkHealth(
  apiBaseUrl: string | null | undefined,
  fetchImpl: FetchLike = (input, init) => globalThis.fetch(input, init)
): Promise<HealthResult> {
  if (!apiBaseUrl) {
    return { status: 'error', database: 'error' }
  }
  try {
    const base = apiBaseUrl.replace(/\/+$/, '')
    const response = await fetchImpl(`${base}/api/v1/giapha/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000)
    })
    if (!response.ok) {
      return { status: 'error', database: 'error' }
    }
    const data = (await response.json()) as {
      status?: string
      database?: string
    }
    if (data.status === 'ok' && data.database === 'ok') {
      return { status: 'ok', database: 'ok' }
    }
    return { status: 'error', database: 'error' }
  } catch {
    return { status: 'error', database: 'error' }
  }
}
