import { dispatchGiaphaRequest, INTERNAL_SQL_BASE_URL } from '@/lib/db/router'

import { apiBaseUrl, hasDirectSqlEnv } from './config'

/**
 * Executes a Gia Pha backend request directly against TiDB Cloud / MySQL
 * in-process when DATABASE_URL / TIDB_HOST is configured, or proxies to
 * GIAPHA_API_URL when running against an external Go API server.
 */
export async function callGiaphaBackend(
  pathWithSearch: string,
  init: RequestInit
): Promise<Response | null> {
  if (hasDirectSqlEnv()) {
    const req = new Request(`${INTERNAL_SQL_BASE_URL}${pathWithSearch}`, init)
    return dispatchGiaphaRequest(req)
  }

  const base = apiBaseUrl()
  if (!base) return null

  return fetch(`${base}${pathWithSearch}`, {
    ...init,
    cache: 'no-store'
  })
}
