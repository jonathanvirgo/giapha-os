import type { GiaphaApiClient } from '@/lib/api/http'
import type { LinkedRelative } from '@/utils/relationshipValidation'

export interface SavedRelatives {
  parents: LinkedRelative[]
  children: LinkedRelative[]
}

export async function loadSavedRelatives(
  api: GiaphaApiClient,
  personId: string
): Promise<SavedRelatives> {
  const rels = await api.listRelationships({
    personId,
    types: ['biological_child', 'adopted_child']
  })

  const childIds = new Map<string, boolean>()
  const parentIds = new Map<string, boolean>()

  for (const row of rels) {
    const adopted = row.type === 'adopted_child'
    if (row.person_a === personId) {
      childIds.set(
        row.person_b,
        (childIds.get(row.person_b) ?? true) && adopted
      )
    } else if (row.person_b === personId) {
      parentIds.set(
        row.person_a,
        (parentIds.get(row.person_a) ?? true) && adopted
      )
    }
  }

  if (childIds.size === 0 && parentIds.size === 0) {
    return { parents: [], children: [] }
  }

  const ids = [...new Set([...parentIds.keys(), ...childIds.keys()])]
  const relatives = (await api.listPersons({
    ids
  })) as unknown as LinkedRelative[]

  return {
    parents: relatives
      .filter((p) => parentIds.has(p.id))
      .map((p) => ({ ...p, adopted: parentIds.get(p.id) })),
    children: relatives
      .filter((p) => childIds.has(p.id))
      .map((p) => ({ ...p, adopted: childIds.get(p.id) }))
  }
}
