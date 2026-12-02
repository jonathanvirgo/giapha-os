import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { callGiaphaBackend } from '@/lib/api/backendFetch'
import { AUTH_COOKIE_NAME } from '@/lib/api/config'
import { isSameOriginMutation } from '@/lib/api/proxyHelpers'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) {
    return NextResponse.json(
      { success: false, error: 'Cross-origin request rejected' },
      { status: 403 }
    )
  }

  const cookieStore = await cookies()
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value

  if (token) {
    const url = new URL(request.url)
    await callGiaphaBackend(`/api/v1/giapha/auth/logout${url.search}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000)
    }).catch(() => {})
  }

  const response = NextResponse.json({ success: true })
  response.cookies.delete(AUTH_COOKIE_NAME)
  return response
}
