import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { apiBaseUrl, AUTH_COOKIE_NAME } from '@/lib/api/config'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ path: string[] }>
}

async function proxyToGoApi(request: Request, { params }: RouteContext) {
  const base = apiBaseUrl()
  if (!base) {
    return NextResponse.json(
      { success: false, error: 'Missing GIAPHA_API_URL configuration' },
      { status: 503 }
    )
  }

  const { path: segments } = await params
  if (
    !segments ||
    segments.length === 0 ||
    segments.some((s) => !s || s === '..' || s.includes('\\'))
  ) {
    return NextResponse.json(
      { success: false, error: 'Invalid API path' },
      { status: 400 }
    )
  }

  // Never allow browser to call internal auth/login through generic proxy
  const subPath = segments.join('/')
  const incomingUrl = new URL(request.url)
  const targetUrl = `${base}/api/v1/giapha/${subPath}${incomingUrl.search}`

  const cookieStore = await cookies()
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value

  const headers = new Headers()
  const contentType = request.headers.get('content-type')
  if (contentType) headers.set('Content-Type', contentType)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const xff = request.headers.get('x-forwarded-for')
  if (xff) headers.set('X-Forwarded-For', xff)

  const method = request.method.toUpperCase()
  const init: RequestInit = {
    method,
    headers,
    cache: 'no-store'
  }

  if (method !== 'GET' && method !== 'HEAD') {
    const bodyBuffer = await request.arrayBuffer()
    if (bodyBuffer.byteLength > 0) {
      init.body = bodyBuffer
    }
  }

  try {
    const upstream = await fetch(targetUrl, init)
    const respText = await upstream.text()
    return new NextResponse(respText, {
      status: upstream.status,
      headers: {
        'Content-Type':
          upstream.headers.get('content-type') ||
          'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    })
  } catch (err) {
    console.error('Giapha API proxy error:', err)
    return NextResponse.json(
      { success: false, error: 'Cannot connect to backend API server' },
      { status: 502 }
    )
  }
}

export const GET = proxyToGoApi
export const POST = proxyToGoApi
export const PUT = proxyToGoApi
export const DELETE = proxyToGoApi

