import type { GiaphaApiClient } from '@/lib/api/http'
import { ApiError } from '@/lib/api/types'
import { PersonNotDeletedError } from '@/utils/writeErrors'

export async function deleteMember(
  api: GiaphaApiClient,
  memberId: string
): Promise<{ fileRemoved: boolean }> {
  try {
    await api.deletePerson(memberId)
    return { fileRemoved: true }
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.code === 'PERSON_NOT_DELETED' || err.status === 404)
    ) {
      throw new PersonNotDeletedError()
    }
    throw err
  }
}
