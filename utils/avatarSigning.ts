import {
  AVATAR_SIGNED_URL_TTL_SECONDS,
  getAvatarStoragePath,
  getAvatarUrl,
  NO_SIGNED_AVATAR_URLS,
  type SignedAvatarUrls
} from '@/utils/avatar'

export const SIGNED_URL_REUSE_MIN_REMAINING_MS = 12 * 60 * 60 * 1000

export interface AvatarRef {
  avatar_url?: string | null
  updated_at?: string | null
}

export function clearSignedAvatarCache() {
  // No-op: images are served directly from Unified Go Upload CDN URLs or /api/avatar.
}

/**
 * Resolves stored avatar references into browser-usable URLs without requiring
 * external signing round-trips.
 */
export async function signAvatarUrls(
  _client: unknown,
  avatars: Iterable<AvatarRef>,
  now = Date.now()
): Promise<SignedAvatarUrls> {
  const urls: Record<string, string> = {}
  let count = 0
  for (const avatar of avatars) {
    const path = getAvatarStoragePath(avatar.avatar_url)
    if (!path || urls[path]) continue
    const resolved = getAvatarUrl(path)
    if (resolved) {
      urls[path] = resolved
      count++
    }
  }
  if (count === 0) return NO_SIGNED_AVATAR_URLS
  return {
    urls,
    expiresAt: now + AVATAR_SIGNED_URL_TTL_SECONDS * 1000
  }
}
