'use server'

import { getApiClient, getIsAdmin } from '@/lib/api/server'
import { getServerTranslations } from '@/lib/i18n/server'
import {
  DATA_CHECK_KINDS,
  runDataChecks,
  type DataCheckFinding,
  type DataCheckKind,
  type DataCheckPerson,
  type DataCheckRelationship
} from '@/utils/dataChecks'

const MAX_FINDINGS_PER_KIND = 200

export interface DataCheckResult {
  findings: DataCheckFinding[]
  counts: Record<DataCheckKind, number>
}

export async function checkTreeData(): Promise<
  DataCheckResult | { error: string }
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

    const all = runDataChecks(
      persons as unknown as DataCheckPerson[],
      relationships as unknown as DataCheckRelationship[]
    )
    const counts = Object.fromEntries(
      DATA_CHECK_KINDS.map((kind) => [kind, 0])
    ) as Record<DataCheckKind, number>
    const findings = all.filter(
      (f) => ++counts[f.kind] <= MAX_FINDINGS_PER_KIND
    )
    return { findings, counts }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}
