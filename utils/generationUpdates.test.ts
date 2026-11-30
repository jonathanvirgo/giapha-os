import { describe, expect, it } from 'bun:test'

import {
  applyGenerationUpdates,
  buildDescendantGenerationUpdates,
  buildLineageUpdates,
  collectDescendants
} from '@/utils/generationUpdates'
import type { ComputedUpdate } from '@/utils/lineageCompute'
import { fakeApiClient } from '@/utils/testing/fakeApiClient'

function lineageRow(
  id: string,
  changed: boolean,
  extra: Partial<ComputedUpdate> = {}
): ComputedUpdate {
  return {
    id,
    full_name: id,
    old_generation: 1,
    new_generation: 2,
    old_birth_order: null,
    new_birth_order: 1,
    old_is_in_law: false,
    new_is_in_law: false,
    gender: 'male',
    changed,
    ...extra
  }
}

const link = (parent: string, child: string, type = 'biological_child') => ({
  person_a: parent,
  person_b: child,
  type
})

describe('collectDescendants', () => {
  it('finds every descendant of a three-generation tree, nearest first', () => {
    const relationships = [
      link('root', 'son'),
      link('root', 'daughter'),
      link('son', 'grandson'),
      link('daughter', 'granddaughter'),
      link('other', 'stranger')
    ]
    expect(collectDescendants(relationships, 'root')).toEqual([
      'son',
      'daughter',
      'grandson',
      'granddaughter'
    ])
    expect(collectDescendants(relationships, 'grandson')).toEqual([])
  })

  it('follows adopted and biological children and lists a child of two parents once', () => {
    const relationships = [
      link('root', 'child'),
      link('wife', 'child'),
      link('root', 'adopted', 'adopted_child'),
      link('child', 'grandchild'),
      link('adopted', 'grandchild')
    ]
    expect(collectDescendants(relationships, 'root')).toEqual([
      'child',
      'adopted',
      'grandchild'
    ])
    expect(collectDescendants(relationships, 'wife')).toEqual([
      'child',
      'grandchild'
    ])
  })

  it('never includes the root when old data loops back to it', () => {
    const relationships = [
      link('root', 'child'),
      link('child', 'grandchild'),
      link('grandchild', 'root'),
      link('root', 'root')
    ]
    const ids = collectDescendants(relationships, 'root')
    expect(ids).toEqual(['child', 'grandchild'])
    expect(ids).not.toContain('root')
  })
})

describe('buildDescendantGenerationUpdates', () => {
  it('shifts generations, never below 1, and skips members without one', () => {
    expect(
      buildDescendantGenerationUpdates(
        [
          { id: 'a', generation: 3 },
          { id: 'b', generation: 1 },
          { id: 'c', generation: null }
        ],
        -1
      )
    ).toEqual([
      { id: 'a', generation: 2 },
      { id: 'b', generation: 1 }
    ])
  })

  it('only sends the generation column', () => {
    const [row] = buildDescendantGenerationUpdates(
      [{ id: 'a', generation: 2 }],
      2
    )
    expect(Object.keys(row).sort()).toEqual(['generation', 'id'])
  })
})

describe('buildLineageUpdates', () => {
  it('keeps changed rows with the three lineage columns', () => {
    expect(
      buildLineageUpdates([
        lineageRow('a', true, { new_generation: null, new_is_in_law: true }),
        lineageRow('b', false)
      ])
    ).toEqual([{ id: 'a', generation: null, birth_order: 1, is_in_law: true }])
  })
})

describe('applyGenerationUpdates', () => {
  const rows = [
    { id: 'a', generation: 2 },
    { id: 'b', generation: 3 }
  ]

  it('sends every row in one POST /persons/generations call', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { updated: 2 }
    }))
    const result = await applyGenerationUpdates(client, rows)
    expect(result).toEqual({ ok: true, count: 2, legacy: false })
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('POST')
    expect(calls[0].path).toBe('/persons/generations')
    expect(calls[0].body).toEqual({ updates: rows })
  })

  it('makes no call when there is nothing to update', async () => {
    const { client, calls } = fakeApiClient(() => ({ status: 200, body: {} }))
    expect(await applyGenerationUpdates(client, [])).toEqual({
      ok: true,
      count: 0,
      legacy: false
    })
    expect(calls).toHaveLength(0)
  })

  it('reports an API error cleanly', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 400,
      body: { error: 'Updated 1 of 2 members' }
    }))
    const result = await applyGenerationUpdates(client, rows)
    expect(result).toEqual({
      ok: false,
      error: 'Updated 1 of 2 members',
      legacy: false,
      failedIds: []
    })
    expect(calls).toHaveLength(1)
  })
})
