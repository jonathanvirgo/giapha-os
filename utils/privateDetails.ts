import type { GiaphaApiClient } from '@/lib/api/http'

export interface PrivateDetails {
  phone_number?: string | null
  occupation?: string | null
  current_residence?: string | null
}

/**
 * Reads a member's admin-only contact details. A person without any returns
 * `null`; a failed read throws, so callers never mistake "could not read" for
 * "nothing stored".
 */
export async function fetchPrivateDetails(
  api: GiaphaApiClient,
  personId: string
): Promise<Record<string, unknown> | null> {
  const data = await api.getPrivateDetails(personId)
  return data ? { ...data } : null
}
