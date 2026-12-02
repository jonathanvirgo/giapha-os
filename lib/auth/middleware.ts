import { NextResponse, type NextRequest } from 'next/server'

import {
  apiBaseUrl,
  AUTH_COOKIE_NAME,
  hasDirectSqlEnv,
  isApiConfigured
} from '@/lib/api/config'
import { getPublicOrigin } from '@/lib/api/proxyHelpers'
import { authenticateRequest } from '@/lib/db/handlers/auth'
import { INTERNAL_SQL_BASE_URL } from '@/lib/db/router'
import { nextParamFor, safeNextPath } from '@/utils/safeNextPath'

/**
 * Lightweight structural & expiry check on the JWT payload (signature and live
 * `session_version` / `is_active` are verified by DashboardLayout / SQL).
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
  if (!isApiConfigured()) {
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
  // cookie on transient database/network errors.
  if (isLoginPage && token && !isServerAction) {
    if (!hasUnexpiredJwtShape(token)) {
      response.cookies.delete(AUTH_COOKIE_NAME)
      return response
    }

    if (hasDirectSqlEnv()) {
      try {
        const auth = await authenticateRequest(
          new Request(`${INTERNAL_SQL_BASE_URL}/api/v1/giapha/auth/me`, {
            headers: { Authorization: `Bearer ${token}` }
          })
        )
        if (auth.ok) {
          const url = new URL(
            safeNextPath(request.nextUrl.searchParams.get('next')),
            getPublicOrigin(request)
          )
          return NextResponse.redirect(url)
        }
        if (auth.response.status === 401) {
          response.cookies.delete(AUTH_COOKIE_NAME)
        }
      } catch {
        // Transient DB error: keep cookie intact and render /login cleanly.
      }
      return response
    }

    const base = apiBaseUrl()
    if (base) {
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
  }

  return response
}
