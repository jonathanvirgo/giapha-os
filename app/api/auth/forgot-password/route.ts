import { NextResponse } from 'next/server'

import { apiBaseUrl } from '@/lib/api/config'
import { forwardedClientIp } from '@/lib/api/proxyHelpers'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const base = apiBaseUrl()
  if (!base) {
    return NextResponse.json(
      { success: false, error: 'Missing GIAPHA_API_URL configuration' },
      { status: 503 }
    )
  }

  const body = await request.text()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  const clientIp = forwardedClientIp(request)
  if (clientIp) headers['X-Forwarded-For'] = clientIp

  try {
    const upstream = await fetch(`${base}/api/v1/giapha/auth/forgot-password`, {
      method: 'POST',
      headers,
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000)
    })
    const data = await upstream.json().catch(() => ({}))
    return NextResponse.json(data, { status: upstream.status })
  } catch (err) {
    console.error('Giapha forgot-password proxy error:', err)
    return NextResponse.json(
      { success: false, error: 'Cannot connect to backend API server' },
      { status: 502 }
    )
  }
}
