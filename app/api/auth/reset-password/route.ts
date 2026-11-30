import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import {
  apiBaseUrl,
  AUTH_COOKIE_NAME,
  authCookieOptions
} from '@/lib/api/config'
import { forwardedClientIp, isSameOriginMutation } from '@/lib/api/proxyHelpers'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) {
    return NextResponse.json(
      { success: false, error: 'Cross-origin request rejected' },
      { status: 403 }
    )
  }

  const base = apiBaseUrl()
  if (!base) {
    return NextResponse.json(
      { success: false, error: 'Missing GIAPHA_API_URL configuration' },
      { status: 503 }
    )
  }

  const body = await request.text()
  const cookieStore = await cookies()
  const existingToken = cookieStore.get(AUTH_COOKIE_NAME)?.value

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  if (existingToken) headers['Authorization'] = `Bearer ${existingToken}`
  const clientIp = forwardedClientIp(request)
  if (clientIp) headers['X-Forwarded-For'] = clientIp

  try {
    const upstream = await fetch(`${base}/api/v1/giapha/auth/reset-password`, {
      method: 'POST',
      headers,
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000)
    })
    const data = await upstream.json().catch(() => ({}))

    if (!upstream.ok) {
      return NextResponse.json(data, { status: upstream.status })
    }

    const response = NextResponse.json({ success: true })
    if (typeof data?.token === 'string' && data.token) {
      response.cookies.set(AUTH_COOKIE_NAME, data.token, authCookieOptions())
    }
    return response
  } catch (err) {
    console.error('Giapha reset-password proxy error:', err)
    return NextResponse.json(
      { success: false, error: 'Cannot connect to backend API server' },
      { status: 502 }
    )
  }
}
