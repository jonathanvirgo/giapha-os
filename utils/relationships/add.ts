import type { GiaphaApiClient } from '@/lib/api/http'
import { ApiError } from '@/lib/api/types'
import { Person, RelationshipType } from '@/types'
import {
  DatedPerson,
  RelationshipLink,
  RelationshipValidationError,
  relationshipWarning,
  RelationshipWarningError,
  validateRelationship
} from '@/utils/relationshipValidation'
import {
  PersonNotUpdatedError,
  RelationshipNotDeletedError
} from '@/utils/writeErrors'

import {
  AddRelationshipResult,
  errorMessage,
  NewRelationshipInput,
  RelationshipDirection
} from './shared'

export async function deleteRelationship(
  api: GiaphaApiClient,
  relationshipId: string
): Promise<void> {
  try {
    await api.deleteRelationship(relationshipId)
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 404 ||
        err.status === 403 ||
        err.code === 'RELATIONSHIP_NOT_DELETED')
    ) {
      throw new RelationshipNotDeletedError()
    }
    throw err
  }
}

export async function addRelationshipWithTargetSync(
  api: GiaphaApiClient,
  input: NewRelationshipInput
): Promise<AddRelationshipResult> {
  const { personId, selectedTargetId, direction, relType, note } = input

  let personA = personId
  let personB = selectedTargetId

  if (direction === 'parent') {
    personA = selectedTargetId
    personB = personId
  } else if (direction === 'child') {
    personA = personId
    personB = selectedTargetId
  }

  let type: RelationshipType = 'biological_child'
  if (direction === 'spouse') type = 'marriage'
  else if (relType === 'adopted_child') type = 'adopted_child'

  const candidate = { person_a: personA, person_b: personB, type }
  const context = await loadRelationshipContext(api, candidate)
  const invalid = validateRelationship(
    context.persons,
    context.relationships,
    candidate
  )
  if (invalid) throw new RelationshipValidationError(invalid)
  const warning = relationshipWarning(
    context.persons,
    candidate,
    context.relationships
  )
  if (warning && !input.acceptWarnings)
    throw new RelationshipWarningError(warning)

  await api.createRelationship({
    ...candidate,
    note: note ? note : null
  })

  const targetUpdateError = await autoUpdateTargetProperties(
    api,
    selectedTargetId,
    direction,
    input.person
  )
  return { targetUpdateError }
}

async function loadRelationshipContext(
  api: GiaphaApiClient,
  candidate: RelationshipLink
): Promise<{ persons: DatedPerson[]; relationships: RelationshipLink[] }> {
  const pair = [candidate.person_a, candidate.person_b]
  const [pairPersons, pairRels, allParentLinks] = await Promise.all([
    api.listPersons({ ids: pair }),
    api.listRelationships({ personIds: pair }),
    candidate.type !== 'marriage'
      ? api.listRelationships({ types: ['biological_child', 'adopted_child'] })
      : Promise.resolve([])
  ])

  const persons: DatedPerson[] = [...pairPersons]
  const relMap = new Map<string, RelationshipLink>()
  for (const r of [...pairRels, ...allParentLinks]) {
    relMap.set(`${r.type}:${r.person_a}:${r.person_b}`, r)
  }
  const relationships = [...relMap.values()]

  const otherParents = relationships
    .filter(
      (r) =>
        r.type === 'biological_child' &&
        r.person_b === candidate.person_b &&
        !pair.includes(r.person_a)
    )
    .map((r) => r.person_a)

  if (candidate.type === 'biological_child' && otherParents.length > 0) {
    const extra = await api.listPersons({ ids: [...new Set(otherParents)] })
    persons.push(...extra)
  }

  return { persons, relationships }
}

async function autoUpdateTargetProperties(
  api: GiaphaApiClient,
  selectedTargetId: string,
  direction: RelationshipDirection,
  person: Person
): Promise<string | PersonNotUpdatedError | null> {
  try {
    const { person: targetPerson } = await api.getPerson(
      selectedTargetId,
      false
    )
    if (
      targetPerson &&
      (targetPerson.generation == null || targetPerson.is_in_law == null)
    ) {
      const updates: { generation?: number; is_in_law?: boolean } = {}

      if (targetPerson.generation == null && person.generation != null) {
        if (direction === 'child') updates.generation = person.generation + 1
        else if (direction === 'parent')
          updates.generation = person.generation - 1
        else if (direction === 'spouse') updates.generation = person.generation
      }

      if (targetPerson.is_in_law == null) {
        if (direction === 'child' || direction === 'parent')
          updates.is_in_law = false
        else if (direction === 'spouse')
          updates.is_in_law = person.is_in_law !== true
      }

      if (Object.keys(updates).length > 0) {
        await api.updatePerson(selectedTargetId, updates)
      }
    }
    return null
  } catch (err) {
    if (err instanceof ApiError && err.code === 'PERSON_NOT_UPDATED') {
      return new PersonNotUpdatedError()
    }
    return errorMessage(err)
  }
}
