/**
 * Extracts the best client IP header when running behind Cloudflare, Nginx, or Caddy,
 * so the Unified Go API's AuthRateLimit tracks individual end-users rather than
 * collapsing all traffic onto the Next.js container IP.
 */
export function forwardedClientIp(request: Request): string | null {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp

  const xff = request.headers.get('x-forwarded-for')?.trim()
  if (xff) return xff

  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp

  return null
}

/**
 * Defense-in-depth CSRF check for cookie-authenticated mutating requests.
 */
export function isSameOriginMutation(request: Request): boolean {
  const expectedOrigin = new URL(request.url).origin
  const origin = request.headers.get('origin')
  if (origin) return origin === expectedOrigin
  const referer = request.headers.get('referer')
  if (referer) return referer.startsWith(`${expectedOrigin}/`)
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false
  }
  return true
}
