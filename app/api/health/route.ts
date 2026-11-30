import { NextResponse } from 'next/server'

import { apiBaseUrl } from '@/lib/api/config'
import packageJson from '@/package.json'
import { checkHealth } from '@/utils/health'

export const dynamic = 'force-dynamic'

export async function GET() {
  const result = await checkHealth(apiBaseUrl())
  return NextResponse.json(
    { ...result, version: packageJson.version },
    {
      status: result.status === 'ok' ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}
