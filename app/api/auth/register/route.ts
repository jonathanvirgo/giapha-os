import { NextResponse } from 'next/server'

import {
  apiBaseUrl,
  AUTH_COOKIE_NAME,
  authCookieOptions
} from '@/lib/api/config'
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
    const upstream = await fetch(`${base}/api/v1/giapha/auth/register`, {
      method: 'POST',
      headers,
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000)
    })
    const data = await upstream.json().catch(() => ({}))

    if (!upstream.ok || !data?.token) {
      return NextResponse.json(data, { status: upstream.status })
    }

    const response = NextResponse.json(
      {
        success: true,
        user: data.user,
        profile: data.profile
      },
      { status: 201 }
    )
    response.cookies.set(AUTH_COOKIE_NAME, data.token, authCookieOptions())
    return response
  } catch (err) {
    console.error('Giapha auth register proxy error:', err)
    return NextResponse.json(
      { success: false, error: 'Cannot connect to backend API server' },
      { status: 502 }
    )
  }
}
