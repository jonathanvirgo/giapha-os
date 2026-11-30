import { beforeEach, describe, expect, test } from 'bun:test'

import { AVATAR_SIGNED_URL_TTL_SECONDS, NO_SIGNED_AVATAR_URLS } from './avatar'
import { clearSignedAvatarCache, signAvatarUrls } from './avatarSigning'

const refs = (values: (string | null | undefined)[]) =>
  values.map((avatar_url) => ({ avatar_url }))

describe('signAvatarUrls', () => {
  beforeEach(clearSignedAvatarCache)

  test('returns NO_SIGNED_AVATAR_URLS when nothing has an avatar', async () => {
    const result = await signAvatarUrls(null, refs([null, undefined, '']))
    expect(result).toBe(NO_SIGNED_AVATAR_URLS)
  })

  test('deduplicates direct URLs and relative paths', async () => {
    const now = 1_000_000
    const result = await signAvatarUrls(
      null,
      refs([
        'a/1.jpg',
        'a/1.jpg',
        'https://cdn.example/b/2.png',
        '../traversal.jpg',
        null
      ]),
      now
    )

    expect(result.urls).toEqual({
      'a/1.jpg': '/api/avatar?path=a%2F1.jpg',
      'https://cdn.example/b/2.png': 'https://cdn.example/b/2.png'
    })
    expect(result.expiresAt).toBe(now + AVATAR_SIGNED_URL_TTL_SECONDS * 1000)
  })

  test('handles large lists of avatars synchronously without batching errors', async () => {
    const paths = Array.from({ length: 2300 }, (_, i) => `p/${i}.jpg`)
    const result = await signAvatarUrls(null, refs(paths))
    expect(Object.keys(result.urls)).toHaveLength(2300)
  })
})
