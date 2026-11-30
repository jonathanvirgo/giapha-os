'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { getApiClient, getProfile, getUser } from '@/lib/api/server'
import { ApiError } from '@/lib/api/types'
import { getServerTranslations } from '@/lib/i18n/server'
import {
  applyGenerationUpdates,
  buildDescendantGenerationUpdates,
  collectDescendants
} from '@/utils/generationUpdates'
import { isUuid } from '@/utils/uuid'

export async function deleteMemberProfile(memberId: string) {
  const [user, { t }] = await Promise.all([getUser(), getServerTranslations()])

  if (!user) {
    return { error: t('memberDeleteAccessDenied') }
  }

  if (!isUuid(memberId)) {
    return { error: t('invalidProfile') }
  }

  const [profile, api] = await Promise.all([getProfile(), getApiClient()])

  if (
    !profile?.is_active ||
    (profile.role !== 'admin' && profile.role !== 'editor')
  ) {
    return { error: t('memberDeleteAccessDenied') }
  }

  try {
    await api.deletePerson(memberId)
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.code === 'MEMBER_HAS_RELATIONSHIPS') {
        return { error: t('memberHasRelationships') }
      }
      if (err.status === 403 || err.code === 'PERSON_NOT_DELETED') {
        return { error: t('memberDeleteAccessDenied') }
      }
    }
    console.error('Error deleting person:', err)
    return { error: t('memberDeleteError') }
  }

  revalidatePath('/dashboard/members')
  redirect('/dashboard/members')
}

export async function updateDescendantGenerationsAction(
  personId: string,
  generationDelta: number
) {
  const [user, { t }] = await Promise.all([getUser(), getServerTranslations()])

  if (!user) {
    return { error: t('memberEditAccessDenied') }
  }

  if (!isUuid(personId)) {
    return { error: t('invalidProfile') }
  }

  if (
    generationDelta === 0 ||
    !Number.isInteger(generationDelta) ||
    Math.abs(generationDelta) > 100
  ) {
    return generationDelta === 0
      ? { success: true }
      : { error: t('invalidGenerationDelta') }
  }

  const [profile, api] = await Promise.all([getProfile(), getApiClient()])

  if (
    !profile?.is_active ||
    (profile.role !== 'admin' && profile.role !== 'editor')
  ) {
    return { error: t('memberEditAccessDenied') }
  }

  let relationships
  try {
    relationships = await api.listRelationships({
      types: ['biological_child', 'adopted_child']
    })
  } catch (relError) {
    console.error('Error fetching relationships:', relError)
    return { error: t('relationshipsFetchError') }
  }

  const descendantIds = collectDescendants(relationships, personId)
  if (descendantIds.length === 0) return { success: true }

  let persons
  try {
    persons = await api.listPersons({ ids: descendantIds })
  } catch (personsError) {
    console.error('Error fetching persons:', personsError)
    return { error: t('generationsFetchError') }
  }

  const result = await applyGenerationUpdates(
    api,
    buildDescendantGenerationUpdates(persons, generationDelta)
  )

  if (!result.ok) {
    console.error('Error updating descendant generations:', result.error)
    return {
      error: t('generationTransactionError', { error: result.error })
    }
  }

  return { success: true }
}
