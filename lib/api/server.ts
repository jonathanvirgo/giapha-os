import { cookies } from 'next/headers'
import { cache } from 'react'

import type { Person, Profile } from '@/types'

import { apiBaseUrl, AUTH_COOKIE_NAME } from './config'
import { GiaphaApiClient, type SessionData } from './http'
import { ApiError, type AuthUser } from './types'

export function createPublicServerClient(): GiaphaApiClient {
  const base = apiBaseUrl()
  if (!base) {
    throw new ApiError('Missing GIAPHA_API_URL configuration', 503)
  }
  return new GiaphaApiClient({ baseUrl: `${base}/api/v1/giapha` })
}

export async function createServerClient(): Promise<GiaphaApiClient> {
  const base = apiBaseUrl()
  if (!base) {
    throw new ApiError('Missing GIAPHA_API_URL configuration', 503)
  }
  const cookieStore = await cookies()
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value ?? null
  return new GiaphaApiClient({
    baseUrl: `${base}/api/v1/giapha`,
    token
  })
}

export const getApiClient = cache(createServerClient)

/**
 * Fetches `{ user, profile }` once per Next.js request via React `cache()`.
 * Returns null when unauthenticated or session was revoked.
 */
export const getSession = cache(async (): Promise<SessionData | null> => {
  const base = apiBaseUrl()
  if (!base) return null
  const cookieStore = await cookies()
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value
  if (!token) return null

  try {
    const client = await getApiClient()
    return await client.getMe()
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      return null
    }
    console.error('Cannot load Giapha session:', err)
    return null
  }
})

export const getUser = cache(async (): Promise<AuthUser | null> => {
  const session = await getSession()
  return session?.user ?? null
})

export const getProfile = cache(async (): Promise<Profile | null> => {
  const session = await getSession()
  return session?.profile ?? null
})

export const getIsAdmin = cache(async (): Promise<boolean> => {
  const profile = await getProfile()
  return profile?.role === 'admin' && profile.is_active === true
})

export const getPersonById = cache(
  async (
    id: string
  ): Promise<{ person: Person | null; error: Error | null }> => {
    try {
      const client = await getApiClient()
      const { person } = await client.getPerson(id, false)
      return { person, error: null }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return { person: null, error: null }
      }
      return {
        person: null,
        error: err instanceof Error ? err : new Error(String(err))
      }
    }
  }
)

