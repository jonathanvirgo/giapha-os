import { describe, expect, test } from 'bun:test'

import { fakeApiClient } from '@/utils/testing/fakeApiClient'

import { deleteMember } from './deleteMember'
import { PersonNotDeletedError } from './writeErrors'

describe('deleteMember', () => {
  test('deletes the member via DELETE /persons/:id', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { ok: true }
    }))
    await expect(deleteMember(client, 'p1')).resolves.toEqual({
      fileRemoved: true
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('DELETE')
    expect(calls[0].path).toBe('/persons/p1')
  })

  test('404 or PERSON_NOT_DELETED throws PersonNotDeletedError', async () => {
    const { client } = fakeApiClient(() => ({
      status: 404,
      body: { error: 'Not found', code: 'PERSON_NOT_DELETED' }
    }))
    await expect(deleteMember(client, 'p1')).rejects.toBeInstanceOf(
      PersonNotDeletedError
    )
  })

  test('conflict error is rethrown unchanged', async () => {
    const { client } = fakeApiClient(() => ({
      status: 409,
      body: { error: 'Has relationships', code: 'MEMBER_HAS_RELATIONSHIPS' }
    }))
    await expect(deleteMember(client, 'p1')).rejects.toMatchObject({
      status: 409,
      code: 'MEMBER_HAS_RELATIONSHIPS'
    })
  })
})
