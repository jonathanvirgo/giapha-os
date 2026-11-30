import { beforeEach, describe, expect, test } from 'bun:test'

import {
  AVATAR_SIGNED_URL_TTL_SECONDS,
  getAvatarStoragePath,
  NO_SIGNED_AVATAR_URLS,
  resolveAvatarUrl
} from '@/utils/avatar'
import { clearSignedAvatarCache, signAvatarUrls } from '@/utils/avatarSigning'

const CDN_URL = 'https://res.cloudinary.com/demo/image/upload/v1/p1_an.jpg'
const RELATIVE_PATH = '/uploads/p2_binh.png'

describe('getAvatarStoragePath', () => {
  test('accepts https URLs, relative upload paths and filenames', () => {
    expect(getAvatarStoragePath(CDN_URL)).toBe(CDN_URL)
    expect(getAvatarStoragePath(RELATIVE_PATH)).toBe(RELATIVE_PATH)
    expect(getAvatarStoragePath('p3_chi.webp')).toBe('p3_chi.webp')
  })

  test('rejects invalid URLs, path traversal and empty values', () => {
    expect(getAvatarStoragePath('../secret')).toBeNull()
    expect(getAvatarStoragePath('a\\b.png')).toBeNull()
    expect(getAvatarStoragePath('   ')).toBeNull()
    expect(getAvatarStoragePath(null)).toBeNull()
  })
})

describe('resolveAvatarUrl', () => {
  const signed = {
    urls: { 'p1_an.jpg': 'https://cdn.example/signed/p1' },
    expiresAt: 10 * 60 * 1000
  }

  test('uses the cached URL while it is fresh', () => {
    expect(resolveAvatarUrl('p1_an.jpg', signed, 0)).toBe(
      'https://cdn.example/signed/p1'
    )
  })

  test('returns direct https URLs directly and proxies relative paths via /api/avatar', () => {
    expect(resolveAvatarUrl(CDN_URL, NO_SIGNED_AVATAR_URLS)).toBe(CDN_URL)
    expect(resolveAvatarUrl('p9 new.png', signed, 0)).toBe(
      '/api/avatar?path=p9%20new.png'
    )
    expect(resolveAvatarUrl('p1_an.jpg', signed, 6 * 60 * 1000)).toBe(
      '/api/avatar?path=p1_an.jpg'
    )
    expect(resolveAvatarUrl('p1_an.jpg', NO_SIGNED_AVATAR_URLS)).toBe(
      '/api/avatar?path=p1_an.jpg'
    )
  })

  test('returns null when there is no usable avatar', () => {
    expect(resolveAvatarUrl(null, signed)).toBeNull()
    expect(resolveAvatarUrl('../bad.png', signed)).toBeNull()
  })
})

describe('signAvatarUrls', () => {
  beforeEach(clearSignedAvatarCache)
  const refs = (values: (string | null)[]) =>
    values.map((avatar_url) => ({ avatar_url }))

  test('resolves all avatar URLs and deduplicates entries', async () => {
    const result = await signAvatarUrls(
      null,
      refs([CDN_URL, CDN_URL, 'p3_chi.webp', null]),
      1000
    )

    expect(result).toEqual({
      urls: {
        [CDN_URL]: CDN_URL,
        'p3_chi.webp': '/api/avatar?path=p3_chi.webp'
      },
      expiresAt: 1000 + AVATAR_SIGNED_URL_TTL_SECONDS * 1000
    })
  })

  test('returns empty map without avatars', async () => {
    expect(await signAvatarUrls(null, refs([null, '']))).toBe(
      NO_SIGNED_AVATAR_URLS
    )
  })
})
