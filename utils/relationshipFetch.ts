import {
  EnrichedRelationship,
  RelationshipStats
} from '@/components/relationship/relationshipTypes'
import type { GiaphaApiClient } from '@/lib/api/http'
import type { TranslationKey, TranslationValues } from '@/lib/i18n/messages'
import type { Person } from '@/types'
import { NO_SIGNED_AVATAR_URLS, type SignedAvatarUrls } from '@/utils/avatar'
import { signAvatarUrls } from '@/utils/avatarSigning'

type Translate = (key: TranslationKey, values?: TranslationValues) => string

export async function fetchRelationshipData(
  api: GiaphaApiClient,
  personId: string,
  t: Translate
): Promise<{
  relationships: EnrichedRelationship[]
  stats: RelationshipStats
}> {
  const directRels = await api.listRelationships({ personId })
  const otherIds = [
    ...new Set(
      directRels.map((r) => (r.person_a === personId ? r.person_b : r.person_a))
    )
  ]
  const otherPersons =
    otherIds.length > 0 ? await api.listPersons({ ids: otherIds }) : []
  const personMap = new Map<string, Person>(otherPersons.map((p) => [p.id, p]))

  const formattedRels: EnrichedRelationship[] = []

  for (const r of directRels) {
    if (r.person_a === personId) {
      const target = personMap.get(r.person_b)
      if (!target) continue
      const direction: 'parent' | 'child' | 'spouse' =
        r.type === 'marriage' ? 'spouse' : 'child'
      formattedRels.push({
        id: r.id,
        type: r.type,
        direction,
        targetPerson: target,
        note: r.note ?? null,
        createdAt: r.created_at
      })
    } else {
      const target = personMap.get(r.person_a)
      if (!target) continue
      const direction: 'parent' | 'child' | 'spouse' =
        r.type === 'marriage' ? 'spouse' : 'parent'
      formattedRels.push({
        id: r.id,
        type: r.type,
        direction,
        targetPerson: target,
        note: r.note ?? null,
        createdAt: r.created_at
      })
    }
  }

  const children = formattedRels.filter((r) => r.direction === 'child')
  const childrenIds = children.map((r) => r.targetPerson.id)
  const childIdSet = new Set(childrenIds)
  const maleChildIds = new Set(
    children
      .filter((r) => r.targetPerson.gender === 'male')
      .map((r) => r.targetPerson.id)
  )
  const femaleChildIds = new Set(
    children
      .filter((r) => r.targetPerson.gender === 'female')
      .map((r) => r.targetPerson.id)
  )

  let paternalGrandchildren = 0
  let maternalGrandchildren = 0

  if (childrenIds.length > 0) {
    const childRels = await api.listRelationships({ personIds: childrenIds })
    const marriageRels = childRels.filter((r) => r.type === 'marriage')
    const spouseIds = [
      ...new Set(marriageRels.flatMap((m) => [m.person_a, m.person_b]))
    ].filter((id) => !personMap.has(id))

    if (spouseIds.length > 0) {
      const spouses = await api.listPersons({ ids: spouseIds })
      for (const s of spouses) personMap.set(s.id, s)
    }

    const seenMarriage = new Set<string>()
    for (const m of marriageRels) {
      if (seenMarriage.has(m.id)) continue
      seenMarriage.add(m.id)
      const isAChild = childIdSet.has(m.person_a)
      const childPerson = personMap.get(isAChild ? m.person_a : m.person_b)
      const spousePerson = personMap.get(isAChild ? m.person_b : m.person_a)
      if (spousePerson && childPerson) {
        let noteLabel = t('spouseOf', { name: childPerson.full_name })
        if (spousePerson.gender === 'female') {
          noteLabel = t('daughterInLawOf', { name: childPerson.full_name })
        } else if (spousePerson.gender === 'male') {
          noteLabel = t('sonInLawOf', { name: childPerson.full_name })
        }
        if (m.note) noteLabel += ` - ${m.note}`
        formattedRels.push({
          id: m.id + '_inlaw',
          type: 'marriage',
          direction: 'child_in_law',
          targetPerson: spousePerson,
          note: noteLabel
        })
      }
    }

    for (const r of childRels) {
      if (r.type !== 'biological_child' && r.type !== 'adopted_child') continue
      if (maleChildIds.has(r.person_a)) paternalGrandchildren++
      if (femaleChildIds.has(r.person_a)) maternalGrandchildren++
    }
  }

  const stats = computeRelationshipStats(
    formattedRels,
    paternalGrandchildren,
    maternalGrandchildren
  )

  return { relationships: formattedRels, stats }
}

function computeRelationshipStats(
  formattedRels: EnrichedRelationship[],
  paternalGrandchildren: number,
  maternalGrandchildren: number
): RelationshipStats {
  const biologicalChildrenList = formattedRels.filter(
    (r) => r.direction === 'child' && r.type === 'biological_child'
  )
  const biologicalChildren = biologicalChildrenList.length
  const maleBiologicalChildren = biologicalChildrenList.filter(
    (c) => c.targetPerson.gender === 'male'
  ).length
  const femaleBiologicalChildren = biologicalChildrenList.filter(
    (c) => c.targetPerson.gender === 'female'
  ).length

  const daughterInLaw = formattedRels.filter(
    (r) => r.direction === 'child_in_law' && r.targetPerson.gender === 'female'
  ).length
  const sonInLaw = formattedRels.filter(
    (r) => r.direction === 'child_in_law' && r.targetPerson.gender === 'male'
  ).length

  return {
    biologicalChildren,
    maleBiologicalChildren,
    femaleBiologicalChildren,
    paternalGrandchildren,
    maternalGrandchildren,
    sonInLaw,
    daughterInLaw
  }
}

export async function signRelationshipAvatars(
  api: GiaphaApiClient,
  relationships: EnrichedRelationship[]
): Promise<SignedAvatarUrls> {
  try {
    return await signAvatarUrls(
      api,
      relationships.map((r) => r.targetPerson)
    )
  } catch (err) {
    console.error('Cannot sign relative avatars:', err)
    return NO_SIGNED_AVATAR_URLS
  }
}
