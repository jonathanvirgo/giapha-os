import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import {
  apiBaseUrl,
  AUTH_COOKIE_NAME,
  authCookieOptions
} from '@/lib/api/config'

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
  const cookieStore = await cookies()
  const existingToken = cookieStore.get(AUTH_COOKIE_NAME)?.value

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  if (existingToken) headers['Authorization'] = `Bearer ${existingToken}`
  const xff = request.headers.get('x-forwarded-for')
  if (xff) headers['X-Forwarded-For'] = xff

  const upstream = await fetch(`${base}/api/v1/giapha/auth/reset-password`, {
    method: 'POST',
    headers,
    body,
    cache: 'no-store'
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
}

