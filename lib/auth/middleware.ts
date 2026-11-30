import { NextResponse, type NextRequest } from 'next/server'

import { apiBaseUrl, AUTH_COOKIE_NAME } from '@/lib/api/config'
import { getPublicOrigin } from '@/lib/api/proxyHelpers'
import { nextParamFor, safeNextPath } from '@/utils/safeNextPath'

/**
 * Lightweight structural & expiry check on the JWT payload (signature and live
 * `session_version` / `is_active` are verified by Go API in DashboardLayout).
 * Avoids doubling `/auth/me` round-trips on every `/dashboard/*` navigation.
 */
function hasUnexpiredJwtShape(token: string): boolean {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return false
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const payload = JSON.parse(atob(padded)) as {
      exp?: unknown
      subsystem?: unknown
    }
    if (payload.subsystem !== 'giapha') return false
    if (typeof payload.exp !== 'number') return false
    return payload.exp * 1000 > Date.now()
  } catch {
    return false
  }
}

export async function updateSession(request: NextRequest) {
  const base = apiBaseUrl()

  if (!base) {
    if (request.nextUrl.pathname !== '/missing-db-config') {
      const url = request.nextUrl.clone()
      url.pathname = '/missing-db-config'
      return NextResponse.redirect(url)
    }
    return NextResponse.next({ request })
  }

  const response = NextResponse.next({ request })
  const pathname = request.nextUrl.pathname
  const isProtectedPath = pathname.startsWith('/dashboard')
  const isLoginPage = pathname.startsWith('/login')
  const isServerAction = request.headers.has('next-action')

  if (!isProtectedPath && !isLoginPage) {
    return response
  }

  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value

  if (isProtectedPath) {
    if (!token || !hasUnexpiredJwtShape(token)) {
      const url = request.nextUrl.clone()
      url.pathname = '/login'
      url.search = ''
      const next = nextParamFor(pathname, request.nextUrl.search)
      if (next) url.searchParams.set('next', next)
      const redirect = NextResponse.redirect(url)
      if (token) redirect.cookies.delete(AUTH_COOKIE_NAME)
      return redirect
    }
    return response
  }

  // On /login: verify live session before redirecting to /dashboard so a revoked
  // cookie never causes a /login <-> /dashboard redirect loop. Never delete the
  // cookie on transient network errors (e.g. brief Go API restart during deploy).
  if (isLoginPage && token && !isServerAction) {
    if (!hasUnexpiredJwtShape(token)) {
      response.cookies.delete(AUTH_COOKIE_NAME)
      return response
    }
    try {
      const res = await fetch(`${base}/api/v1/giapha/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(4_000)
      })
      if (res.ok) {
        const url = new URL(
          safeNextPath(request.nextUrl.searchParams.get('next')),
          getPublicOrigin(request)
        )
        return NextResponse.redirect(url)
      }
      if (res.status === 401) {
        response.cookies.delete(AUTH_COOKIE_NAME)
      }
    } catch {
      // Transient backend outage: keep cookie intact and render /login cleanly.
    }
  }

  return response
}
