/**
 * Resolve stored avatar/media values (direct https:// CDN URLs from the Unified
 * Go Upload API, relative Go upload paths like `/uploads/...` or
 * `/api/upload/telegram/...`, or legacy path-only filenames).
 */
export function getAvatarStoragePath(value: string | null | undefined) {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) return null

  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return trimmed
      }
      return null
    } catch {
      return null
    }
  }

  return trimmed
}

export function getAvatarUrl(value: string | null | undefined) {
  const normalized = getAvatarStoragePath(value)
  if (!normalized) return null
  if (normalized.startsWith('https://') || normalized.startsWith('http://')) {
    return normalized
  }
  return `/api/avatar?path=${encodeURIComponent(normalized)}`
}

export const AVATAR_SIGNED_URL_TTL_SECONDS = 24 * 60 * 60
const SIGNED_URL_EXPIRY_MARGIN_MS = 5 * 60 * 1000

export interface SignedAvatarUrls {
  urls: Record<string, string>
  expiresAt: number
}

export const NO_SIGNED_AVATAR_URLS: SignedAvatarUrls = {
  urls: {},
  expiresAt: 0
}

export function resolveAvatarUrl(
  value: string | null | undefined,
  signed: SignedAvatarUrls,
  now = Date.now()
) {
  const path = getAvatarStoragePath(value)
  if (!path) return null
  const url = signed.urls[path]
  if (url && now < signed.expiresAt - SIGNED_URL_EXPIRY_MARGIN_MS) return url
  return getAvatarUrl(path)
}
