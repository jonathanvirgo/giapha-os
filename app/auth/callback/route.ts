import { NextResponse } from 'next/server'

import { getPublicOrigin } from '@/lib/api/proxyHelpers'
import { safeNextPath } from '@/utils/safeNextPath'

export async function GET(request: Request) {
  const requestUrl = new URL(request.url)
  const publicOrigin = getPublicOrigin(request)
  const type = requestUrl.searchParams.get('type')
  const token = requestUrl.searchParams.get('token')

  if (type === 'recovery') {
    const dest = new URL('/auth/reset-password', publicOrigin)
    if (token) dest.searchParams.set('token', token)
    return NextResponse.redirect(dest)
  }

  const next = safeNextPath(requestUrl.searchParams.get('next'))
  return NextResponse.redirect(new URL(next, publicOrigin))
}
