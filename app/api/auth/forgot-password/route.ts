import { NextResponse } from 'next/server'

import { apiBaseUrl } from '@/lib/api/config'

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
  const xff = request.headers.get('x-forwarded-for')
  if (xff) headers['X-Forwarded-For'] = xff

  const upstream = await fetch(`${base}/api/v1/giapha/auth/forgot-password`, {
    method: 'POST',
    headers,
    body,
    cache: 'no-store'
  })
  const data = await upstream.json().catch(() => ({}))
  return NextResponse.json(data, { status: upstream.status })
}

