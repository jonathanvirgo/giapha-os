import type { GiaphaApiClient } from '@/lib/api/http'
import type { ComputedUpdate } from '@/utils/lineageCompute'

export interface GenerationUpdate {
  id: string
  generation?: number | null
  birth_order?: number | null
  is_in_law?: boolean
}

export function collectDescendants(
  relationships: { person_a: string; person_b: string }[],
  rootId: string
): string[] {
  const childrenMap = new Map<string, string[]>()
  for (const r of relationships) {
    const children = childrenMap.get(r.person_a)
    if (children) children.push(r.person_b)
    else childrenMap.set(r.person_a, [r.person_b])
  }

  const visited = new Set<string>([rootId])
  const order = [rootId]
  for (let i = 0; i < order.length; i++) {
    for (const child of childrenMap.get(order[i]) ?? []) {
      if (!visited.has(child)) {
        visited.add(child)
        order.push(child)
      }
    }
  }
  return order.slice(1)
}

export function buildDescendantGenerationUpdates(
  persons: { id: string; generation: number | null }[],
  delta: number
): GenerationUpdate[] {
  return persons
    .filter((p) => p.generation !== null && p.generation !== undefined)
    .map((p) => ({
      id: p.id,
      generation: Math.max(1, (p.generation as number) + delta)
    }))
}

export function buildLineageUpdates(
  updates: ComputedUpdate[]
): GenerationUpdate[] {
  return updates
    .filter((u) => u.changed)
    .map((u) => ({
      id: u.id,
      generation: u.new_generation,
      birth_order: u.new_birth_order,
      is_in_law: u.new_is_in_law
    }))
}

export type ApplyGenerationUpdatesResult =
  | { ok: true; count: number; legacy: boolean }
  | { ok: false; error: string; legacy: boolean; failedIds: string[] }

export async function applyGenerationUpdates(
  api: GiaphaApiClient,
  updates: GenerationUpdate[]
): Promise<ApplyGenerationUpdatesResult> {
  if (updates.length === 0) return { ok: true, count: 0, legacy: false }

  try {
    const count = await api.updateGenerations(updates)
    return { ok: true, count, legacy: false }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      legacy: false,
      failedIds: []
    }
  }
}
