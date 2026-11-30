import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { apiBaseUrl, AUTH_COOKIE_NAME } from '@/lib/api/config'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const base = apiBaseUrl()
  const cookieStore = await cookies()
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value

  if (base && token) {
    const url = new URL(request.url)
    await fetch(`${base}/api/v1/giapha/auth/logout${url.search}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store'
    }).catch(() => {})
  }

  const response = NextResponse.json({ success: true })
  response.cookies.delete(AUTH_COOKIE_NAME)
  return response
}

