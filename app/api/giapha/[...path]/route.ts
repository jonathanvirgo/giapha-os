import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { apiBaseUrl, AUTH_COOKIE_NAME } from '@/lib/api/config'
import { forwardedClientIp, isSameOriginMutation } from '@/lib/api/proxyHelpers'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ path: string[] }>
}

const BLOCKED_PROXY_PREFIXES = [
  'auth/login',
  'auth/register',
  'auth/forgot-password',
  'auth/reset-password',
  'approval'
]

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
    segments.some(
      (s) =>
        !s || s === '.' || s === '..' || s.includes('\\') || s.includes('/')
    )
  ) {
    return NextResponse.json(
      { success: false, error: 'Invalid API path' },
      { status: 400 }
    )
  }

  // Block public auth & approval routes from the generic proxy so browser JS
  // can never obtain raw JWTs outside the HttpOnly /api/auth/* cookie handlers.
  const subPath = segments.join('/')
  if (
    BLOCKED_PROXY_PREFIXES.some(
      (prefix) => subPath === prefix || subPath.startsWith(`${prefix}/`)
    )
  ) {
    return NextResponse.json(
      { success: false, error: 'Forbidden proxy path' },
      { status: 403 }
    )
  }

  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'HEAD' && !isSameOriginMutation(request)) {
    return NextResponse.json(
      { success: false, error: 'Cross-origin request rejected' },
      { status: 403 }
    )
  }

  const incomingUrl = new URL(request.url)
  const targetUrl = `${base}/api/v1/giapha/${subPath}${incomingUrl.search}`

  const cookieStore = await cookies()
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value

  const headers = new Headers()
  const contentType = request.headers.get('content-type')
  if (contentType) headers.set('Content-Type', contentType)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const clientIp = forwardedClientIp(request)
  if (clientIp) headers.set('X-Forwarded-For', clientIp)

  const timeoutMs =
    subPath.startsWith('upload/') || subPath.startsWith('data/')
      ? 120_000
      : 30_000

  const init: RequestInit = {
    method,
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs)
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
