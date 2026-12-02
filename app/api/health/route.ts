import { NextResponse } from 'next/server'

import { apiBaseUrl, hasDirectSqlEnv } from '@/lib/api/config'
import { directSqlFetch, INTERNAL_SQL_BASE_URL } from '@/lib/db/router'
import packageJson from '@/package.json'
import { checkHealth } from '@/utils/health'

export const dynamic = 'force-dynamic'

export async function GET() {
  const result = hasDirectSqlEnv()
    ? await checkHealth(INTERNAL_SQL_BASE_URL, directSqlFetch)
    : await checkHealth(apiBaseUrl())

  return NextResponse.json(
    { ...result, version: packageJson.version },
    {
      status: result.status === 'ok' ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}
