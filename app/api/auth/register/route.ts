import { NextResponse } from 'next/server'

import { callGiaphaBackend } from '@/lib/api/backendFetch'
import { AUTH_COOKIE_NAME, authCookieOptions } from '@/lib/api/config'
import { forwardedClientIp } from '@/lib/api/proxyHelpers'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const body = await request.text()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  const clientIp = forwardedClientIp(request)
  if (clientIp) headers['X-Forwarded-For'] = clientIp
  for (const h of ['host', 'x-forwarded-host', 'x-forwarded-proto', 'origin']) {
    const v = request.headers.get(h)
    if (v) headers[h] = v
  }

  try {
    const upstream = await callGiaphaBackend('/api/v1/giapha/auth/register', {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(15_000)
    })
    if (!upstream) {
      return NextResponse.json(
        { success: false, error: 'Missing DATABASE_URL configuration' },
        { status: 503 }
      )
    }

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
    console.error('Giapha auth register error:', err)
    return NextResponse.json(
      { success: false, error: 'Cannot connect to database or backend server' },
      { status: 502 }
    )
  }
}
