import { NextResponse } from 'next/server'

import { apiBaseUrl } from '@/lib/api/config'
import { getProfile } from '@/lib/api/server'
import { fetchTelegramImageById } from '@/lib/db/upload'

export const runtime = 'nodejs'

const ALLOWED_RELATIVE_PREFIXES = [
  '/uploads/',
  '/api/upload/telegram/',
  '/api/telegram/stream/'
]

const TELEGRAM_PREFIXES = ['/api/upload/telegram/', '/api/telegram/stream/']

/**
 * Authenticated proxy for relative media paths (Telegram Bot storage or
 * Unified Go API `/uploads/...`) so images remain same-origin for canvas export
 * and private to active family members.
 */
export async function GET(request: Request) {
  const requestedPath =
    new URL(request.url).searchParams.get('path')?.trim() || ''

  if (
    !requestedPath ||
    requestedPath.length > 1024 ||
    requestedPath.includes('..') ||
    requestedPath.includes('\\') ||
    requestedPath.includes('?') ||
    requestedPath.includes('#') ||
    /[\u0000-\u001f\u007f]/.test(requestedPath) ||
    /%2e|%2f|%5c/i.test(requestedPath)
  ) {
    return new NextResponse('Invalid media path', { status: 400 })
  }

  const profile = await getProfile()
  if (!profile) return new NextResponse('Unauthorized', { status: 401 })
  if (!profile.is_active) return new NextResponse('Forbidden', { status: 403 })

  // Direct Telegram Bot stream when running standalone on Vercel without Go API
  const tgPrefix = TELEGRAM_PREFIXES.find((p) => requestedPath.startsWith(p))
  if (tgPrefix && process.env.TELEGRAM_BOT_TOKEN?.trim()) {
    const fileId = requestedPath.slice(tgPrefix.length).trim()
    const tgImage = await fetchTelegramImageById(fileId)
    if (tgImage) {
      return new NextResponse(tgImage.body, {
        headers: {
          'Cache-Control': 'private, max-age=86400',
          'Content-Type': tgImage.contentType,
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff'
        }
      })
    }
  }

  const base = apiBaseUrl()
  if (!base)
    return new NextResponse('Media source not configured', { status: 404 })

  let baseOrigin: string
  let target: URL
  try {
    const baseUrl = new URL(base)
    baseOrigin = baseUrl.origin
    if (
      ALLOWED_RELATIVE_PREFIXES.some((prefix) =>
        requestedPath.startsWith(prefix)
      )
    ) {
      target = new URL(requestedPath, baseOrigin)
    } else {
      const clean = requestedPath.replace(/^\/+/, '')
      target = new URL(`/uploads/${encodeURIComponent(clean)}`, baseOrigin)
    }
  } catch {
    return new NextResponse('Invalid media path', { status: 400 })
  }

  if (
    target.origin !== baseOrigin ||
    !ALLOWED_RELATIVE_PREFIXES.some((prefix) =>
      target.pathname.startsWith(prefix)
    )
  ) {
    return new NextResponse('Invalid media path', { status: 400 })
  }

  try {
    const upstream = await fetch(target.toString(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000)
    })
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
