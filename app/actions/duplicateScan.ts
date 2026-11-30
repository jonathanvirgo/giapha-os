'use server'

import { getApiClient, getIsAdmin } from '@/lib/api/server'
import { getServerTranslations } from '@/lib/i18n/server'
import {
  groupPossibleDuplicates,
  type DuplicateGroup,
  type DuplicateScanPerson,
  type DuplicateScanRelationship
} from '@/utils/duplicatePeople'

const MAX_DUPLICATE_GROUPS = 200

export interface DuplicateScanResult {
  groups: DuplicateGroup[]
  remaining: number
}

export async function scanPossibleDuplicates(): Promise<
  DuplicateScanResult | { error: string }
> {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  if (!isAdmin) return { error: t('dataAccessDenied') }

  try {
    const api = await getApiClient()
    const [persons, relationships] = await Promise.all([
      api.listPersons({ order: 'id' }),
      api.listRelationships()
    ])

    const groups = groupPossibleDuplicates(
      persons as unknown as DuplicateScanPerson[],
      relationships as unknown as DuplicateScanRelationship[]
    )
    return {
      groups: groups.slice(0, MAX_DUPLICATE_GROUPS),
      remaining: Math.max(0, groups.length - MAX_DUPLICATE_GROUPS)
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}
