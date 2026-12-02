export const AUTH_COOKIE_NAME = 'giapha_auth_token'
export const AUTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 30 // 30 days

/**
 * Checks whether direct SQL connection variables (TiDB Cloud / MySQL) are set.
 * Lightweight string-only check safe for middleware/proxy as well as server routes.
 */
export function hasDirectSqlEnv(): boolean {
  const url = (
    process.env.TIDB_DATABASE_URL ||
    process.env.DATABASE_URL ||
    process.env.MYSQL_URL ||
    ''
  ).trim()
  if (url) return true

  const host = (process.env.TIDB_HOST || process.env.DB_HOST || '').trim()
  const user = (process.env.TIDB_USER || process.env.DB_USER || '').trim()
  const db = (
    process.env.TIDB_DATABASE ||
    process.env.DB_GIAPHA ||
    process.env.DB_NAME ||
    ''
  ).trim()
  return Boolean(host && user && db)
}

/**
 * Optional external Unified Go API URL fallback when direct SQL is not configured.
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
  return hasDirectSqlEnv() || Boolean(apiBaseUrl())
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
