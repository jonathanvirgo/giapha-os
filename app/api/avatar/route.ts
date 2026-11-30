import { NextResponse } from 'next/server'

import { apiBaseUrl } from '@/lib/api/config'
import { getProfile } from '@/lib/api/server'

export const runtime = 'nodejs'

const ALLOWED_RELATIVE_PREFIXES = [
  '/uploads/',
  '/api/upload/telegram/',
  '/api/telegram/stream/'
]

/**
 * Authenticated proxy for relative media paths served by the Unified Go API
 * (e.g. `/uploads/...` or `/api/upload/telegram/...`) so images remain same-origin
 * for canvas export and private to active family members.
 */
export async function GET(request: Request) {
  const requestedPath =
    new URL(request.url).searchParams.get('path')?.trim() || ''

  if (
    !requestedPath ||
    requestedPath.length > 1024 ||
    requestedPath.includes('..') ||
    requestedPath.includes('\\')
  ) {
    return new NextResponse('Invalid media path', { status: 400 })
  }

  const profile = await getProfile()
  if (!profile) return new NextResponse('Unauthorized', { status: 401 })
  if (!profile.is_active) return new NextResponse('Forbidden', { status: 403 })

  const base = apiBaseUrl()
  if (!base) return new NextResponse('Backend not configured', { status: 503 })

  let targetUrl: string
  if (
    ALLOWED_RELATIVE_PREFIXES.some((prefix) => requestedPath.startsWith(prefix))
  ) {
    targetUrl = `${base}${requestedPath}`
  } else {
    // Legacy relative filename fallback under Go /uploads/
    const clean = requestedPath.replace(/^\/+/, '')
    targetUrl = `${base}/uploads/${encodeURIComponent(clean)}`
  }

  try {
    const upstream = await fetch(targetUrl, { cache: 'no-store' })
    if (!upstream.ok) {
      return new NextResponse('Not found', {
        status: upstream.status === 404 ? 404 : 502
      })
    }

    const contentType =
      upstream.headers.get('content-type') || 'application/octet-stream'
    if (!contentType.startsWith('image/')) {
      return new NextResponse('Unsupported media type', { status: 415 })
    }

    const body = await upstream.arrayBuffer()
    return new NextResponse(body, {
      headers: {
        'Cache-Control': 'private, max-age=86400',
        'Content-Type': contentType,
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
      }
    })
  } catch {
    return new NextResponse('Upstream error', { status: 502 })
  }
}
