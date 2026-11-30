import { NextResponse } from 'next/server'

import { safeNextPath } from '@/utils/safeNextPath'

export async function GET(request: Request) {
  const requestUrl = new URL(request.url)
  const type = requestUrl.searchParams.get('type')
  const token = requestUrl.searchParams.get('token')

  if (type === 'recovery') {
    const dest = new URL('/auth/reset-password', requestUrl.origin)
    if (token) dest.searchParams.set('token', token)
    return NextResponse.redirect(dest)
  }

  const next = safeNextPath(requestUrl.searchParams.get('next'))
  return NextResponse.redirect(new URL(next, requestUrl.origin))
}
