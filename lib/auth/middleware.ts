import { NextResponse, type NextRequest } from 'next/server'

import { apiBaseUrl, AUTH_COOKIE_NAME } from '@/lib/api/config'
import { nextParamFor, safeNextPath } from '@/utils/safeNextPath'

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
  let isAuthenticated = false

  if (token) {
    try {
      const res = await fetch(`${base}/api/v1/giapha/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store'
      })
      if (res.ok) {
        isAuthenticated = true
      } else if (res.status === 401) {
        // Clear revoked/expired cookie
        response.cookies.delete(AUTH_COOKIE_NAME)
      }
    } catch {
      // Transient backend outage: let the page handle error gracefully
    }
  }

  if (isProtectedPath && !isAuthenticated) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = ''
    const next = nextParamFor(pathname, request.nextUrl.search)
    if (next) url.searchParams.set('next', next)
    const redirect = NextResponse.redirect(url)
    if (token) redirect.cookies.delete(AUTH_COOKIE_NAME)
    return redirect
  }

  if (isLoginPage && isAuthenticated && !isServerAction) {
    const url = new URL(
      safeNextPath(request.nextUrl.searchParams.get('next')),
      request.nextUrl.origin
    )
    return NextResponse.redirect(url)
  }

  return response
}

