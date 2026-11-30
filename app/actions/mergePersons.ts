'use server'

import { revalidatePath } from 'next/cache'

import { getApiClient, getIsAdmin } from '@/lib/api/server'
import { getServerTranslations } from '@/lib/i18n/server'
import {
  mergeIdsProblem,
  previewMerge,
  type MergePerson,
  type MergePreview,
  type MergePrivateDetails,
  type MergeRelationshipRow
} from '@/utils/mergePersons'

export interface MergeSummary {
  relationships_moved: number
  relationships_dropped: number
  details_fields_filled: number
  person_fields_filled: number
}

type MergeResult = { summary: MergeSummary } | { error: string }

export async function loadMergePreview(
  keepId: string,
  dropId: string
): Promise<MergePreview | { error: string }> {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  if (!isAdmin) return { error: t('dataAccessDenied') }
  const problem = mergeIdsProblem(keepId, dropId)
  if (problem === 'same') return { error: t('mergeSameMember') }
  if (problem === 'invalid') return { error: t('mergeInvalidMember') }

  try {
    const api = await getApiClient()
    const [keepRes, dropRes, pairRels, lineage] = await Promise.all([
      api.getPerson(keepId, true),
      api.getPerson(dropId, true),
      api.listRelationships({ personIds: [keepId, dropId] }),
      api.listRelationships({ types: ['biological_child', 'adopted_child'] })
    ])

    const keep = keepRes.person as unknown as MergePerson
    const drop = dropRes.person as unknown as MergePerson
    if (!keep || !drop) return { error: t('mergeMemberMissing') }

    const privateKeep = keepRes.privateDetails as MergePrivateDetails | null
    const privateDrop = dropRes.privateDetails as MergePrivateDetails | null
    const pairLinks = pairRels as unknown as MergeRelationshipRow[]

    const parentIds = [
      ...new Set(
        pairLinks
          .filter(
            (r) =>
              r.type === 'biological_child' &&
              (r.person_b === keepId || r.person_b === dropId)
          )
          .map((r) => r.person_a)
      )
    ]

    const parents =
      parentIds.length > 0 ? await api.listPersons({ ids: parentIds }) : []
    const genders: Record<string, string | null> = {}
    for (const row of parents) genders[row.id] = row.gender

    const preview = previewMerge({
      keep,
      drop,
      relationships: pairLinks,
      privateKeep,
      privateDrop,
      lineage,
      genders
    })

    const otherIds = [
      ...new Set(
        [
          ...preview.moved,
          ...preview.droppedPair,
          ...preview.droppedDuplicates
        ].map((r) => r.otherId)
      )
    ]
    const names = new Map<string, string>()
    if (otherIds.length > 0) {
      const others = await api.listPersons({ ids: otherIds })
      for (const row of others) names.set(row.id, row.full_name)
    }
    const withNames = (rows: MergePreview['moved']): MergePreview['moved'] =>
      rows.map((r) => ({ ...r, otherName: names.get(r.otherId) ?? '' }))

    return {
      ...preview,
      moved: withNames(preview.moved),
      droppedPair: withNames(preview.droppedPair),
      droppedDuplicates: withNames(preview.droppedDuplicates)
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

export async function mergePersons(
  keepId: string,
  dropId: string
): Promise<MergeResult> {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  if (!isAdmin) return { error: t('dataAccessDenied') }
  if (!keepId || !dropId || keepId === dropId)
    return { error: t('mergeSameMember') }

  try {
    const api = await getApiClient()
    const summary = await api.mergePersons(keepId, dropId)

    revalidatePath('/dashboard')
    revalidatePath('/dashboard/members')
    revalidatePath('/dashboard/data')

    return { summary }
  } catch (err) {
    return {
      error: t('mergeFailed', {
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }
}
