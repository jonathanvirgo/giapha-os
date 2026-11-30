import { describe, expect, test } from 'bun:test'

import { emptyBulkChildRow } from '@/components/relationship/relationshipTypes'
import { Person } from '@/types'
import { MAX_NAME, MAX_NOTE, TextTooLongError } from '@/utils/limits'
import { memberSearchCache } from '@/utils/memberSearchCache'
import {
  addRelationshipWithTargetSync,
  bulkCreateChildren,
  createSpouseWithMarriage,
  deleteRelationship
} from '@/utils/relationshipMutations'
import { RelationshipValidationError } from '@/utils/relationshipValidation'
import {
  fakeApiClient,
  type FakeApiRequest,
  type FakeApiResponse
} from '@/utils/testing/fakeApiClient'
import {
  PersonNotCreatedError,
  PersonNotUpdatedError,
  PersonOrphanedError,
  RelationshipNotDeletedError
} from '@/utils/writeErrors'

const denied: FakeApiResponse = {
  status: 403,
  body: { error: 'permission denied for table relationships' }
}

function child(name: string) {
  return { ...emptyBulkChildRow(), name }
}

function bulkInput(names: string[], otherParentId = '') {
  return {
    children: names.map(child),
    parentId: 'parent-1',
    otherParentId,
    parentGeneration: 3,
    parents: []
  }
}

function respondWith(
  override?: (req: FakeApiRequest) => FakeApiResponse | undefined
) {
  let nextId = 0
  return (req: FakeApiRequest): FakeApiResponse => {
    const custom = override?.(req)
    if (custom) return custom
    if (req.path === '/persons' && req.method === 'POST') {
      return { status: 201, body: { data: { id: `child-${++nextId}` } } }
    }
    if (req.path.startsWith('/persons/') && req.method === 'DELETE') {
      return { status: 200, body: { ok: true } }
    }
    if (req.path === '/relationships' && req.method === 'POST') {
      return { status: 201, body: { items: [], data: { id: 'rel-1' } } }
    }
    return { status: 200, body: { data: [] } }
  }
}

describe('bulkCreateChildren row checks', () => {
  const year = new Date().getFullYear()
  const cases: [string, string, string, string][] = [
    ['12abc', '12abc', '', 'invalidBirthYear'],
    ['-5', '-5', '', 'invalidBirthYear'],
    ['1990.5', '1990.5', '', 'invalidBirthYear'],
    ['0', '0', '', 'invalidBirthYear'],
    ['2099', '2099', '', 'birthYearInFuture'],
    ['order 0', '', '0', 'invalidBirthOrder'],
    ['order -1', '', '-1', 'invalidBirthOrder'],
    ['order 2x', '', '2x', 'invalidBirthOrder']
  ]
  for (const [label, birthYear, birthOrder, code] of cases) {
    test(`${label} is refused and nothing is saved`, async () => {
      const { client, calls } = fakeApiClient(respondWith())
      const input = bulkInput(['An', 'Bình'])
      input.children[1] = { ...input.children[1], birthYear, birthOrder }
      const error = await bulkCreateChildren(client, input).catch((e) => e)
      expect(error).toBeInstanceOf(RelationshipValidationError)
      expect(error.code).toBe(code)
      expect(error.subject).toBe('Bình')
      expect(calls).toHaveLength(0)
    })
  }

  test('a name over the backup limit is refused and nothing is saved', async () => {
    const { client, calls } = fakeApiClient(respondWith())
    const input = bulkInput(['An', 'a'.repeat(MAX_NAME + 1)])
    const error = await bulkCreateChildren(client, input).catch((e) => e)
    expect(error).toBeInstanceOf(TextTooLongError)
    expect(error).toMatchObject({ label: 'fullName', max: MAX_NAME })
    expect(calls).toHaveLength(0)
  })

  test('a name of exactly the limit (spaces around trimmed) is saved', async () => {
    const { client } = fakeApiClient(respondWith())
    const input = bulkInput([` ${'a'.repeat(MAX_NAME)} `])
    const result = await bulkCreateChildren(client, input)
    expect(result.created).toBe(1)
  })

  test('empty and valid values are saved', async () => {
    const { client, calls } = fakeApiClient(respondWith())
    const input = bulkInput(['An', 'Bình'])
    input.children[0] = { ...input.children[0], birthYear: ' 1990 ' }
    input.children[1] = {
      ...input.children[1],
      birthYear: String(year),
      birthOrder: '2'
    }
    const result = await bulkCreateChildren(client, input)
    expect(result.created).toBe(2)
    const inserts = calls.filter(
      (c) => c.path === '/persons' && c.method === 'POST'
    )
    expect(inserts[0].body).toMatchObject({ birth_year: 1990 })
    expect(inserts[1].body).toMatchObject({
      birth_year: year,
      birth_order: 2
    })
  })
})

describe('bulkCreateChildren', () => {
  test('creates every child with one batch insert linking both parents', async () => {
    const { client, calls } = fakeApiClient(respondWith())
    const result = await bulkCreateChildren(
      client,
      bulkInput(['An', 'Bình'], 'parent-2')
    )

    expect(result).toEqual({ created: 2, failures: [] })
    const links = calls.filter(
      (c) => c.path === '/relationships' && c.method === 'POST'
    )
    expect(links).toHaveLength(2)
    expect(links[0].body).toEqual({
      items: [
        { person_a: 'parent-1', person_b: 'child-1', type: 'biological_child' },
        { person_a: 'parent-2', person_b: 'child-1', type: 'biological_child' }
      ]
    })
  })

  test('a failed parent link fails that child and removes the new person', async () => {
    const { client, calls } = fakeApiClient(
      respondWith((req) => {
        const payload = req.body as
          { items?: { person_b: string }[] } | undefined
        if (
          req.path === '/relationships' &&
          req.method === 'POST' &&
          payload?.items?.[0].person_b === 'child-2'
        ) {
          return denied
        }
      })
    )
    const result = await bulkCreateChildren(client, bulkInput(['An', 'Bình']))

    expect(result.created).toBe(1)
    expect(result.failures).toHaveLength(1)
    expect(result.failures[0].child.name).toBe('Bình')
    expect(result.failures[0].error).toBe(
      'permission denied for table relationships'
    )
    expect(result.failures[0].orphaned).toBe(false)
    const removed = calls.find(
      (c) => c.path === '/persons/child-2' && c.method === 'DELETE'
    )
    expect(removed).toBeDefined()
  })

  test('a child that could not be removed again is reported as orphaned', async () => {
    const { client } = fakeApiClient(
      respondWith((req) => {
        if (req.path === '/relationships' && req.method === 'POST')
          return denied
        if (req.path.startsWith('/persons/') && req.method === 'DELETE') {
          return { status: 403, body: { error: 'cannot delete' } }
        }
      })
    )
    const result = await bulkCreateChildren(client, bulkInput(['An']))

    expect(result.created).toBe(0)
    expect(result.failures[0].orphaned).toBe(true)
  })

  test('a failed person insert fails the row without linking it', async () => {
    const { client, calls } = fakeApiClient(
      respondWith((req) =>
        req.path === '/persons' && req.method === 'POST'
          ? { status: 403, body: { error: 'insert refused' } }
          : undefined
      )
    )
    const result = await bulkCreateChildren(client, bulkInput(['An']))

    expect(result).toEqual({
      created: 0,
      failures: [
        {
          child: expect.objectContaining({ name: 'An' }),
          error: 'insert refused',
          orphaned: false
        }
      ]
    })
    expect(calls.some((c) => c.path === '/relationships')).toBe(false)
  })
})

describe('addRelationshipWithTargetSync', () => {
  const person = {
    id: 'me',
    generation: 4,
    is_in_law: false
  } as unknown as Person
  const input = {
    personId: 'me',
    selectedTargetId: 'target',
    direction: 'child' as const,
    relType: 'biological_child' as const,
    note: '',
    person
  }

  function respond(
    override?: (req: FakeApiRequest) => FakeApiResponse | undefined
  ) {
    return (req: FakeApiRequest): FakeApiResponse => {
      const custom = override?.(req)
      if (custom) return custom
      if (req.path === '/persons/target' && req.method === 'GET') {
        return {
          status: 200,
          body: { data: { id: 'target', generation: null, is_in_law: null } }
        }
      }
      if (req.path === '/persons/target' && req.method === 'PUT') {
        return { status: 200, body: { data: { id: 'target' } } }
      }
      if (req.path === '/relationships' && req.method === 'POST') {
        return { status: 201, body: { data: { id: 'rel-1' } } }
      }
      return { status: 200, body: { data: [] } }
    }
  }

  test('fills in the target generation and in-law flag', async () => {
    const { client, calls } = fakeApiClient(respond())
    const result = await addRelationshipWithTargetSync(client, input)

    expect(result).toEqual({ targetUpdateError: null })
    const update = calls.find(
      (c) => c.path === '/persons/target' && c.method === 'PUT'
    )
    expect(update?.body).toEqual({ generation: 5, is_in_law: false })
  })

  test('a failed target update is returned, not swallowed', async () => {
    const { client } = fakeApiClient(
      respond((req) =>
        req.path === '/persons/target' && req.method === 'PUT'
          ? { status: 500, body: { error: 'update refused' } }
          : undefined
      )
    )
    const result = await addRelationshipWithTargetSync(client, input)
    expect(result).toEqual({ targetUpdateError: 'update refused' })
  })

  test('a target update returning PERSON_NOT_UPDATED returns PersonNotUpdatedError', async () => {
    const { client } = fakeApiClient(
      respond((req) =>
        req.path === '/persons/target' && req.method === 'PUT'
          ? {
              status: 404,
              body: { error: 'Not updated', code: 'PERSON_NOT_UPDATED' }
            }
          : undefined
      )
    )
    const result = await addRelationshipWithTargetSync(client, input)
    expect(result.targetUpdateError).toBeInstanceOf(PersonNotUpdatedError)
  })

  test('a failed target read is returned as well', async () => {
    const { client, calls } = fakeApiClient(
      respond((req) =>
        req.path === '/persons/target' && req.method === 'GET'
          ? { status: 500, body: { error: 'read refused' } }
          : undefined
      )
    )
    const result = await addRelationshipWithTargetSync(client, input)
    expect(result).toEqual({ targetUpdateError: 'read refused' })
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  test('a failed relationship insert throws', async () => {
    const { client } = fakeApiClient(
      respond((req) =>
        req.path === '/relationships' && req.method === 'POST'
          ? denied
          : undefined
      )
    )
    await expect(
      addRelationshipWithTargetSync(client, input)
    ).rejects.toMatchObject({
      message: 'permission denied for table relationships'
    })
  })
})

describe('deleteRelationship', () => {
  test('deletes the relationship via DELETE /relationships/:id', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { ok: true }
    }))
    await deleteRelationship(client, 'rel-1')
    expect(calls[0].method).toBe('DELETE')
    expect(calls[0].path).toBe('/relationships/rel-1')
  })

  test('403/404 throws RelationshipNotDeletedError', async () => {
    const { client } = fakeApiClient(() => ({
      status: 404,
      body: { error: 'Not found', code: 'RELATIONSHIP_NOT_DELETED' }
    }))
    await expect(deleteRelationship(client, 'rel-1')).rejects.toBeInstanceOf(
      RelationshipNotDeletedError
    )
  })

  test('a server error is thrown as is', async () => {
    const { client } = fakeApiClient(() => ({
      status: 500,
      body: { error: 'offline' }
    }))
    await expect(deleteRelationship(client, 'rel-1')).rejects.toMatchObject({
      message: 'offline'
    })
  })
})

describe('createSpouseWithMarriage', () => {
  const person = { id: 'p1', gender: 'male' } as Person
  const input = { person, name: 'Lan', birthYear: '', note: '' }

  test('an insert returning no person id throws PersonNotCreatedError', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { data: null }
    }))
    await expect(
      createSpouseWithMarriage(client, input)
    ).rejects.toBeInstanceOf(PersonNotCreatedError)
    expect(calls.some((c) => c.path === '/relationships')).toBe(false)
  })

  test('a server error is rethrown as is', async () => {
    const { client } = fakeApiClient(() => denied)
    await expect(createSpouseWithMarriage(client, input)).rejects.toMatchObject(
      { message: 'permission denied for table relationships' }
    )
  })

  test('a failed marriage insert removes the new person and rethrows', async () => {
    const { client, calls } = fakeApiClient((req) => {
      if (req.path === '/relationships' && req.method === 'POST') return denied
      if (req.path.startsWith('/persons/') && req.method === 'DELETE') {
        return { status: 200, body: { ok: true } }
      }
      return { status: 201, body: { data: { id: 's1' } } }
    })
    await expect(createSpouseWithMarriage(client, input)).rejects.toMatchObject(
      { message: 'permission denied for table relationships' }
    )
    const removed = calls.find(
      (c) => c.path === '/persons/s1' && c.method === 'DELETE'
    )
    expect(removed).toBeDefined()
  })

  test('a person that could not be removed again is reported as orphaned', async () => {
    const { client } = fakeApiClient((req) => {
      if (req.path === '/relationships' && req.method === 'POST') return denied
      if (req.path.startsWith('/persons/') && req.method === 'DELETE') {
        return { status: 500, body: { error: 'offline' } }
      }
      return { status: 201, body: { data: { id: 's1' } } }
    })
    const error = await createSpouseWithMarriage(client, input).catch((e) => e)
    expect(error).toBeInstanceOf(PersonOrphanedError)
    expect(error).toMatchObject({
      personId: 's1',
      reason: 'permission denied for table relationships'
    })
  })

  test('a name over the backup limit is refused and nothing is saved', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 201,
      body: { data: { id: 's1' } }
    }))
    const error = await createSpouseWithMarriage(client, {
      ...input,
      name: 'a'.repeat(MAX_NAME + 1)
    }).catch((e) => e)
    expect(error).toBeInstanceOf(TextTooLongError)
    expect(error).toMatchObject({ label: 'fullName', max: MAX_NAME })
    expect(calls).toHaveLength(0)
  })

  test('a note over the backup limit is refused and nothing is saved', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 201,
      body: { data: { id: 's1' } }
    }))
    const error = await createSpouseWithMarriage(client, {
      ...input,
      note: 'n'.repeat(MAX_NOTE + 1)
    }).catch((e) => e)
    expect(error).toMatchObject({ label: 'note', max: MAX_NOTE })
    expect(calls).toHaveLength(0)
  })

  test.each([
    ['2099', 'birthYearInFuture'],
    ['-5', 'invalidBirthYear'],
    ['12abc', 'invalidBirthYear'],
    ['1.5', 'invalidBirthYear'],
    ['1e3', 'invalidBirthYear'],
    ['0', 'invalidBirthYear']
  ])(
    'birth year %p is refused with %p and nothing is saved',
    async (birthYear, code) => {
      const { client, calls } = fakeApiClient(() => ({
        status: 201,
        body: { data: { id: 's1' } }
      }))
      const error = await createSpouseWithMarriage(client, {
        ...input,
        birthYear
      }).catch((e) => e)
      expect(error).toBeInstanceOf(RelationshipValidationError)
      expect(error).toMatchObject({ code })
      expect(calls).toHaveLength(0)
    }
  )

  test.each([
    ['', undefined],
    ['1950', 1950],
    [' 1950 ', 1950]
  ])('birth year %p saves %p', async (birthYear, saved) => {
    const { client, calls } = fakeApiClient((req) =>
      req.path === '/persons'
        ? { status: 201, body: { data: { id: 's1' } } }
        : { status: 201, body: { data: { id: 'm1' } } }
    )
    await expect(
      createSpouseWithMarriage(client, { ...input, birthYear })
    ).resolves.toBe('s1')
    const insert = calls.find((c) => c.path === '/persons')
    expect(insert?.body).toMatchObject({ full_name: 'Lan' })
    expect((insert?.body as { birth_year?: number }).birth_year).toBe(saved)
  })
})

describe('member search cache', () => {
  const cached = () => memberSearchCache.set([{ id: 'old' } as never])

  test('adding a spouse clears it', async () => {
    cached()
    const { client } = fakeApiClient(() => ({
      status: 201,
      body: { data: { id: 's1' } }
    }))
    await createSpouseWithMarriage(client, {
      person: { id: 'p1', gender: 'male' } as Person,
      name: 'Lan',
      birthYear: '',
      note: ''
    })
    expect(memberSearchCache.get()).toBeNull()
  })

  test('adding several children clears it', async () => {
    cached()
    const { client } = fakeApiClient(respondWith())
    const result = await bulkCreateChildren(client, bulkInput(['An', 'Bình']))
    expect(result.created).toBe(2)
    expect(memberSearchCache.get()).toBeNull()
  })
})

describe('cycle check on a large tree', () => {
  test('finds the person among more than 1000 descendants of one parent', async () => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({
      id: `r${i}`,
      person_a: 'target',
      person_b: i === 1200 ? 'me' : `c${i}`,
      type: 'biological_child'
    }))
    const { client } = fakeApiClient((req) => {
      if (req.path === '/relationships' && req.method === 'GET') {
        return { status: 200, body: { data: rows } }
      }
      return { status: 200, body: { data: [] } }
    })
    await expect(
      addRelationshipWithTargetSync(client, {
        personId: 'me',
        selectedTargetId: 'target',
        direction: 'child',
        relType: 'biological_child',
        note: '',
        person: { id: 'me', generation: 4, is_in_law: false } as Person
      })
    ).rejects.toBeInstanceOf(RelationshipValidationError)
  })
})
