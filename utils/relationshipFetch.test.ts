import { beforeEach, describe, expect, test } from 'bun:test'

import type { Person, Relationship } from '@/types'

import { clearSignedAvatarCache } from './avatarSigning'
import {
  fetchRelationshipData,
  signRelationshipAvatars
} from './relationshipFetch'
import { fakeApiClient } from './testing/fakeApiClient'

const t = (key: string, values?: Record<string, string | number>) =>
  values?.name ? `${key}:${values.name}` : key

function person(id: string, gender: Person['gender'], name = id): Person {
  return { id, full_name: name, gender } as Person
}

const me = 'me'

function setup(opts: {
  direct?: Relationship[]
  childRels?: Relationship[]
  persons?: Person[]
  fail?: 'direct' | 'persons' | 'children'
}) {
  const personMap = new Map((opts.persons ?? []).map((p) => [p.id, p]))
  return fakeApiClient((req) => {
    if (req.path === '/relationships') {
      if (req.query.has('person_id')) {
        if (opts.fail === 'direct') {
          return { status: 500, body: { error: 'direct failed' } }
        }
        return { status: 200, body: { data: opts.direct ?? [] } }
      }
      if (req.query.has('person_ids')) {
        if (opts.fail === 'children') {
          return { status: 500, body: { error: 'children failed' } }
        }
        return { status: 200, body: { data: opts.childRels ?? [] } }
      }
    }
    if (req.path === '/persons') {
      if (opts.fail === 'persons') {
        return { status: 500, body: { error: 'persons failed' } }
      }
      const ids = (req.query.get('ids') ?? '').split(',').filter(Boolean)
      const data = ids
        .map((id) => personMap.get(id))
        .filter((p): p is Person => Boolean(p))
      return { status: 200, body: { data } }
    }
    return { status: 200, body: { data: [] } }
  })
}

const rel = (
  id: string,
  type: Relationship['type'],
  person_a: string,
  person_b: string,
  note: string | null = null
): Relationship => ({
  id,
  type,
  person_a,
  person_b,
  note,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z'
})

describe('fetchRelationshipData', () => {
  test('gives a person with no relationships empty stats and no extra queries', async () => {
    const { client, calls } = setup({})
    const result = await fetchRelationshipData(client, me, t)
    expect(result.relationships).toEqual([])
    expect(result.stats).toEqual({
      biologicalChildren: 0,
      maleBiologicalChildren: 0,
      femaleBiologicalChildren: 0,
      paternalGrandchildren: 0,
      maternalGrandchildren: 0,
      sonInLaw: 0,
      daughterInLaw: 0
    })
    expect(calls).toHaveLength(1)
  })

  test('maps the direction from the side the person is on', async () => {
    const { client } = setup({
      direct: [
        rel('r1', 'biological_child', me, 'kid'),
        rel('r2', 'marriage', me, 'wife', 'm. 1990'),
        rel('r3', 'adopted_child', 'dad', me)
      ],
      persons: [
        person('kid', 'male'),
        person('wife', 'female'),
        person('dad', 'male')
      ]
    })
    const { relationships } = await fetchRelationshipData(client, me, t)
    expect(
      relationships.map((r) => [r.id, r.direction, r.targetPerson.id, r.note])
    ).toEqual([
      ['r1', 'child', 'kid', null],
      ['r2', 'spouse', 'wife', 'm. 1990'],
      ['r3', 'parent', 'dad', null]
    ])
  })

  test('throws when a query fails', async () => {
    for (const fail of ['direct', 'persons', 'children'] as const) {
      const { client } = setup({
        direct: [rel('r1', 'biological_child', me, 'kid')],
        persons: [person('kid', 'male')],
        fail
      })
      await expect(fetchRelationshipData(client, me, t)).rejects.toMatchObject({
        message: `${fail} failed`
      })
    }
  })

  test('adds the spouses of children as in-laws with a translated note', async () => {
    const son = person('son', 'male', 'Son')
    const daughter = person('daughter', 'female', 'Daughter')
    const sonwife = person('sonwife', 'female')
    const daughterhusband = person('daughterhusband', 'male')
    const { client } = setup({
      direct: [
        rel('r1', 'biological_child', me, 'son'),
        rel('r2', 'biological_child', me, 'daughter')
      ],
      childRels: [
        rel('m1', 'marriage', 'son', 'sonwife', '1 year'),
        rel('m2', 'marriage', 'daughterhusband', 'daughter'),
        rel('m3', 'marriage', 'son', 'missing')
      ],
      persons: [son, daughter, sonwife, daughterhusband]
    })

    const { relationships, stats } = await fetchRelationshipData(client, me, t)
    const inLaws = relationships.filter((r) => r.direction === 'child_in_law')
    expect(inLaws.map((r) => [r.id, r.targetPerson.id, r.note])).toEqual([
      ['m1_inlaw', 'sonwife', 'daughterInLawOf:Son - 1 year'],
      ['m2_inlaw', 'daughterhusband', 'sonInLawOf:Daughter']
    ])
    expect(stats.daughterInLaw).toBe(1)
    expect(stats.sonInLaw).toBe(1)
  })

  test('uses a plain spouse note when the in-law has no male/female gender', async () => {
    const kid = person('kid', 'male', 'Kid')
    const partner = person('partner', 'other')
    const { client } = setup({
      direct: [rel('r1', 'biological_child', me, 'kid')],
      childRels: [rel('m1', 'marriage', 'kid', 'partner')],
      persons: [kid, partner]
    })
    const { relationships } = await fetchRelationshipData(client, me, t)
    expect(relationships.at(-1)?.note).toBe('spouseOf:Kid')
  })

  test('counts biological children by gender and grandchildren by line', async () => {
    const { client } = setup({
      direct: [
        rel('r1', 'biological_child', me, 'son'),
        rel('r2', 'biological_child', me, 'daughter'),
        rel('r3', 'adopted_child', me, 'adopted')
      ],
      childRels: [
        rel('g1', 'biological_child', 'son', 'gc1'),
        rel('g2', 'biological_child', 'son', 'gc2'),
        rel('g3', 'biological_child', 'daughter', 'gc3'),
        rel('g4', 'adopted_child', 'adopted', 'gc4')
      ],
      persons: [
        person('son', 'male'),
        person('daughter', 'female'),
        person('adopted', 'male')
      ]
    })
    const { stats } = await fetchRelationshipData(client, me, t)
    expect(stats).toMatchObject({
      biologicalChildren: 2,
      maleBiologicalChildren: 1,
      femaleBiologicalChildren: 1,
      paternalGrandchildren: 3,
      maternalGrandchildren: 1
    })
  })

  test('deduplicates repeated marriage ids', async () => {
    const a = person('ca', 'male')
    const b = person('cb', 'female')
    const marriage = rel('m1', 'marriage', 'ca', 'cb')
    const { client } = setup({
      direct: [
        rel('r1', 'biological_child', me, 'ca'),
        rel('r2', 'biological_child', me, 'cb')
      ],
      childRels: [marriage, marriage],
      persons: [a, b]
    })
    const result = await fetchRelationshipData(client, me, t)
    expect(
      result.relationships.filter((r) => r.direction === 'child_in_law')
    ).toHaveLength(1)
  })
})

describe('signRelationshipAvatars', () => {
  beforeEach(clearSignedAvatarCache)

  const relative = (id: string, avatar_url: string | null) => ({
    id: `r-${id}`,
    type: 'biological_child' as const,
    direction: 'child' as const,
    note: null,
    targetPerson: { ...person(id, 'male'), avatar_url }
  })

  test('resolves every relative avatar and deduplicates paths', async () => {
    const relationships = [
      relative('p1', 'https://cdn.test/a/1.jpg'),
      relative('p2', 'a/2.jpg'),
      relative('p6', null),
      relative('p1', 'https://cdn.test/a/1.jpg')
    ]
    const { client } = fakeApiClient()
    const signed = await signRelationshipAvatars(client, relationships)
    expect(signed.urls).toEqual({
      'https://cdn.test/a/1.jpg': 'https://cdn.test/a/1.jpg',
      'a/2.jpg': '/api/avatar?path=a%2F2.jpg'
    })
  })
})
