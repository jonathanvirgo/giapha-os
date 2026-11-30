import { parseSiteOrigin } from '@/lib/siteUrl'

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

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null
  const first = value.split(',')[0]?.trim()
  return first || null
}

/**
 * Resolves the browser-facing public origin even when Next.js runs over plain
 * HTTP (`http://127.0.0.1:3000` / `http://0.0.0.0:3000`) behind an HTTPS reverse
 * proxy such as Nginx, Caddy, or Cloudflare.
 */
export function getPublicOrigin(request: Request): string {
  const rawUrl = new URL(request.url)
  const forwardedProto = firstHeaderValue(
    request.headers.get('x-forwarded-proto')
  )?.toLowerCase()
  const proto =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? `${forwardedProto}:`
      : rawUrl.protocol

  const forwardedHost =
    firstHeaderValue(request.headers.get('x-forwarded-host')) ||
    firstHeaderValue(request.headers.get('host'))

  if (forwardedHost && !/^0\.0\.0\.0(:\d+)?$/.test(forwardedHost)) {
    try {
      return new URL(`${proto}//${forwardedHost}`).origin
    } catch {
      // Fall through to APP_URL / rawUrl
    }
  }

  const appOrigin = parseSiteOrigin(process.env.APP_URL)
  if (appOrigin) return appOrigin

  return rawUrl.origin
}

/**
 * Defense-in-depth CSRF check for cookie-authenticated mutating requests.
 * Supports direct local requests as well as HTTPS reverse proxies (Nginx/Cloudflare).
 */
export function isSameOriginMutation(request: Request): boolean {
  const allowed = new Set<string>([
    new URL(request.url).origin,
    getPublicOrigin(request)
  ])
  const appOrigin = parseSiteOrigin(process.env.APP_URL)
  if (appOrigin) allowed.add(appOrigin)

  const origin = request.headers.get('origin')
  if (origin) return allowed.has(origin)

  const referer = request.headers.get('referer')
  if (referer) {
    try {
      return allowed.has(new URL(referer).origin)
    } catch {
      return false
    }
  }

  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false
  }
  return true
}
