import { BulkChildRow } from '@/components/relationship/relationshipTypes'
import type { GiaphaApiClient } from '@/lib/api/http'
import { vnToday } from '@/utils/dateHelpers'
import { checkTextLength, MAX_NAME } from '@/utils/limits'
import { memberSearchCache } from '@/utils/memberSearchCache'
import {
  DatedPerson,
  RelationshipValidationCode,
  RelationshipValidationError,
  validateNewChildren
} from '@/utils/relationshipValidation'

import { errorMessage } from './shared'

export interface BulkChildInput {
  child: BulkChildRow
  parentId: string
  otherParentId: string
  parentGeneration: number | null
}

const MAX_INT = 2147483647

function parseWholeNumber(value: string): number | null {
  const text = value.trim()
  if (!/^\d+$/.test(text)) return null
  const number = Number(text)
  return number <= MAX_INT ? number : null
}

export function parseBirthYear(value: string): number | null {
  if (value.trim() === '') return null
  return parseWholeNumber(value) ?? NaN
}

function parseBirthOrder(value: string): number | null {
  if (value.trim() === '') return null
  return parseWholeNumber(value) ?? NaN
}

export function validateChildRow(
  row: Pick<BulkChildRow, 'birthYear' | 'birthOrder'>,
  today: Date = vnToday()
): RelationshipValidationCode | null {
  const year = parseBirthYear(row.birthYear)
  if (year != null) {
    if (Number.isNaN(year) || year < 1) return 'invalidBirthYear'
    if (year > today.getFullYear()) return 'birthYearInFuture'
  }
  const order = parseBirthOrder(row.birthOrder)
  if (order != null && (Number.isNaN(order) || order < 1))
    return 'invalidBirthOrder'
  return null
}

export interface BulkChildFailure {
  child: BulkChildRow
  error: string
  orphaned: boolean
}

export interface BulkCreateResult {
  created: number
  failures: BulkChildFailure[]
}

type ChildOutcome =
  { ok: true } | { ok: false; error: string; orphaned: boolean }

async function createChildWithParents(
  api: GiaphaApiClient,
  { child, parentId, otherParentId, parentGeneration }: BulkChildInput
): Promise<ChildOutcome> {
  const personPayload: Record<string, unknown> = {
    full_name: child.name.trim(),
    gender: child.gender,
    is_in_law: false
  }

  if (parentGeneration != null) {
    personPayload.generation = parentGeneration + 1
  }
  const birthYear = parseBirthYear(child.birthYear)
  if (birthYear != null) personPayload.birth_year = birthYear
  const birthOrder = parseBirthOrder(child.birthOrder)
  if (birthOrder != null) personPayload.birth_order = birthOrder

  try {
    const newPersonData = await api.createPerson(personPayload)
    if (!newPersonData?.id) {
      return { ok: false, error: 'no id returned', orphaned: false }
    }

    const newChildId: string = newPersonData.id
    memberSearchCache.clear()
    const parentIds = [parentId]
    if (otherParentId && otherParentId !== 'unknown') {
      parentIds.push(otherParentId)
    }

    try {
      await api.createRelationships(
        parentIds.map((id) => ({
          person_a: id,
          person_b: newChildId,
          type: 'biological_child' as const
        }))
      )
      return { ok: true }
    } catch (linkError) {
      let orphaned = false
      try {
        await api.deletePerson(newChildId)
      } catch {
        orphaned = true
      }
      return {
        ok: false,
        error: errorMessage(linkError),
        orphaned
      }
    }
  } catch (err) {
    return { ok: false, error: errorMessage(err), orphaned: false }
  }
}

export async function bulkCreateChildren(
  api: GiaphaApiClient,
  input: {
    children: BulkChildRow[]
    parentId: string
    otherParentId: string
    parentGeneration: number | null
    parents: DatedPerson[]
  }
): Promise<BulkCreateResult> {
  const { children, parentId, otherParentId, parentGeneration } = input

  for (const child of children) {
    checkTextLength('fullName', child.name.trim(), MAX_NAME)
    const code = validateChildRow(child)
    if (code) throw new RelationshipValidationError(code, child.name.trim())
  }

  const invalid = validateNewChildren(
    input.parents,
    children.map((child) => ({ birthYear: parseBirthYear(child.birthYear) }))
  )
  if (invalid) {
    throw new RelationshipValidationError(
      invalid.code,
      children[invalid.index].name.trim()
    )
  }

  let created = 0
  const failures: BulkChildFailure[] = []

  const BATCH_SIZE = 5
  for (let i = 0; i < children.length; i += BATCH_SIZE) {
    const batch = children.slice(i, i + BATCH_SIZE)
    const results = await Promise.all(
      batch.map((child) =>
        createChildWithParents(api, {
          child,
          parentId,
          otherParentId,
          parentGeneration
        })
      )
    )
    results.forEach((result, index) => {
      if (result.ok) created++
      else
        failures.push({
          child: batch[index],
          error: result.error,
          orphaned: result.orphaned
        })
    })
  }

  return { created, failures }
}
