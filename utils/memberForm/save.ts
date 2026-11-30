import { updateDescendantGenerationsAction } from '@/app/actions/member'
import { ApiError } from '@/lib/api/types'
import { Person } from '@/types'
import { IMAGE_EXTENSIONS, readImageType } from '@/utils/imageUpload'
import {
  errorMessage,
  InvalidAvatarError,
  LaterStepError
} from '@/utils/memberForm/errors'
import type {
  SaveMemberOptions,
  SaveMemberResult
} from '@/utils/memberForm/types'
import {
  buildPersonData,
  MemberFormFields,
  slugify
} from '@/utils/memberFormHelpers'
import { PersonChangedError, PersonNotUpdatedError } from '@/utils/writeErrors'

export async function saveMember(
  options: SaveMemberOptions
): Promise<SaveMemberResult> {
  const {
    api,
    isEditing,
    initialData,
    fields,
    deathValues,
    avatarUrl,
    avatarFile,
    isAdmin,
    privateLoaded = true,
    privateFields,
    hasGenerationChanged,
    updateDescendantGenerations
  } = options

  let currentAvatarUrl = avatarUrl
  const fullFields: MemberFormFields = {
    ...fields,
    deathYear: deathValues.year,
    deathMonth: deathValues.month,
    deathDay: deathValues.day,
    deathLunarYear: deathValues.lunarYear,
    deathLunarMonth: deathValues.lunarMonth,
    deathLunarDay: deathValues.lunarDay
  }

  const avatarType = avatarFile ? await readImageType(avatarFile) : null
  if (avatarFile && !avatarType) throw new InvalidAvatarError()

  let currentPersonId = initialData?.id
  let createdPerson: Person | undefined
  let savedUpdatedAt: string | undefined
  const warnings: string[] = []
  const isNew = !isEditing || !currentPersonId
  const fail = (err: unknown) => {
    if (!isNew) throw new LaterStepError(err, savedUpdatedAt)
    warnings.push(errorMessage(err))
  }

  const personPayload = buildPersonData(
    fullFields,
    currentAvatarUrl || null,
    true
  )

  if (!isEditing || !currentPersonId) {
    const newPerson = await api.createPerson(personPayload)
    currentPersonId = newPerson.id
    createdPerson = newPerson
    savedUpdatedAt = newPerson.updated_at
  } else {
    try {
      const updated = await api.updatePerson(currentPersonId, {
        ...personPayload,
        ...(initialData?.updated_at
          ? { expected_updated_at: initialData.updated_at }
          : {})
      })
      savedUpdatedAt = updated.updated_at
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'PERSON_CHANGED' || err.status === 409) {
          throw new PersonChangedError()
        }
        if (
          err.code === 'PERSON_NOT_UPDATED' ||
          err.status === 404 ||
          err.status === 403
        ) {
          throw new PersonNotUpdatedError()
        }
      }
      throw err
    }
  }

  // Upload new avatar via Unified Go Upload API
  if (avatarFile && avatarType && currentPersonId) {
    try {
      const fileExt = IMAGE_EXTENSIONS[avatarType]
      const slugName = slugify(fields.fullName)
      const fileName = `${currentPersonId}_${slugName}.${fileExt}`
      const uploadRes = await api.uploadAvatar(avatarFile, fileName)
      currentAvatarUrl = uploadRes.url

      const updated = await api.updatePerson(currentPersonId, {
        avatar_url: currentAvatarUrl
      })
      savedUpdatedAt = updated.updated_at
    } catch (err) {
      fail(err)
    }
  }

  // Upsert or delete private details (admin only)
  if (isAdmin && privateLoaded && currentPersonId) {
    const normalizedData = {
      phone_number: privateFields.phoneNumber?.trim() || null,
      occupation: privateFields.occupation?.trim() || null,
      current_residence: privateFields.currentResidence?.trim() || null
    }
    const hasData =
      normalizedData.phone_number ||
      normalizedData.occupation ||
      normalizedData.current_residence

    try {
      if (hasData) {
        await api.upsertPrivateDetails(currentPersonId, normalizedData)
      } else {
        await api.deletePrivateDetails(currentPersonId)
      }
    } catch (err) {
      fail(err)
    }
  }

  // Shift descendants' generations if checked
  let generationUpdateError: string | null = null
  if (hasGenerationChanged && updateDescendantGenerations && currentPersonId) {
    const delta = Number(fields.generation) - (initialData?.generation || 0)
    if (delta !== 0) {
      try {
        const res = await updateDescendantGenerationsAction(
          currentPersonId,
          delta
        )
        if (res.error) generationUpdateError = res.error
      } catch (err) {
        generationUpdateError = (err as Error)?.message || String(err)
      }
    }
  }

  return {
    personId: currentPersonId,
    generationUpdateError,
    warnings,
    savedUpdatedAt,
    createdPerson: createdPerson && {
      ...createdPerson,
      avatar_url: currentAvatarUrl || createdPerson.avatar_url,
      updated_at: savedUpdatedAt ?? createdPerson.updated_at
    }
  }
}
