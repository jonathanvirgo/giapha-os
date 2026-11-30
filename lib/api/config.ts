export const AUTH_COOKIE_NAME = 'giapha_auth_token'
export const AUTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 30 // 30 days

/**
 * Base URL of the Unified Go API server (e.g. https://api.dinhduongtot.net or
 * http://127.0.0.1:3000). Runtime env var (GIAPHA_API_URL) is preferred on the
 * server so Docker images never need build-time URL baking.
 */
export function apiBaseUrl(): string | undefined {
  const raw = (
    process.env.GIAPHA_API_URL ||
    process.env.NEXT_PUBLIC_GIAPHA_API_URL ||
    ''
  ).trim()
  if (!raw) return undefined
  return raw.replace(/\/+$/, '')
}

export function isApiConfigured(): boolean {
  return Boolean(apiBaseUrl())
}

export function authCookieOptions() {
  const secureEnv = process.env.AUTH_COOKIE_SECURE?.trim().toLowerCase()
  const secure =
    secureEnv === 'false'
      ? false
      : secureEnv === 'true'
        ? true
        : process.env.NODE_ENV === 'production'
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    path: '/',
    maxAge: AUTH_COOKIE_MAX_AGE
  }
}
