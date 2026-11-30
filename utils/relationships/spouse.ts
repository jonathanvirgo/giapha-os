import type { GiaphaApiClient } from '@/lib/api/http'
import { Person } from '@/types'
import { checkTextLength, MAX_NAME, MAX_NOTE } from '@/utils/limits'
import { memberSearchCache } from '@/utils/memberSearchCache'
import { RelationshipValidationError } from '@/utils/relationshipValidation'
import { PersonNotCreatedError, PersonOrphanedError } from '@/utils/writeErrors'

import { parseBirthYear, validateChildRow } from './bulkChildren'
import { errorMessage } from './shared'

export interface SpouseInput {
  person: Person
  name: string
  birthYear: string
  note: string
}

export async function createSpouseWithMarriage(
  api: GiaphaApiClient,
  { person, name, birthYear, note }: SpouseInput
): Promise<string> {
  const fullName = name.trim()
  const relationshipNote = note.trim()
  checkTextLength('fullName', fullName, MAX_NAME)
  checkTextLength('note', relationshipNote, MAX_NOTE)
  const yearError = validateChildRow({ birthYear, birthOrder: '' })
  if (yearError) throw new RelationshipValidationError(yearError)
  const year = parseBirthYear(birthYear)

  const newSpouseGender =
    person.gender === 'male'
      ? 'female'
      : person.gender === 'female'
        ? 'male'
        : 'female'

  const personPayload: Record<string, unknown> = {
    full_name: fullName,
    gender: newSpouseGender,
    is_in_law: person.is_in_law === true ? false : true
  }

  if (person.generation != null) {
    personPayload.generation = person.generation
  }
  if (year != null) personPayload.birth_year = year

  const newPersonData = await api.createPerson(personPayload)
  if (!newPersonData?.id) throw new PersonNotCreatedError()

  const newSpouseId = newPersonData.id
  memberSearchCache.clear()

  try {
    await api.createRelationship({
      person_a: person.id,
      person_b: newSpouseId,
      type: 'marriage',
      note: relationshipNote || null
    })
  } catch (relError) {
    try {
      await api.deletePerson(newSpouseId)
    } catch {
      throw new PersonOrphanedError(newSpouseId, errorMessage(relError))
    }
    throw relError
  }

  return newSpouseId
}
