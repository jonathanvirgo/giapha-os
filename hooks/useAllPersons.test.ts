import { describe, expect, test } from 'bun:test'

import { fakeApiClient } from '@/utils/testing/fakeApiClient'

import { loadAllPersons } from './useAllPersons'

const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: String(i), full_name: `P${i}` }))

describe('loadAllPersons', () => {
  test('loads all persons ordered by birth_year', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { data: rows(1005) }
    }))
    const { data, error } = await loadAllPersons(client)
    expect(error).toBeNull()
    expect(data).toHaveLength(1005)
    expect(calls).toHaveLength(1)
    expect(calls[0].path).toBe('/persons')
    expect(calls[0].query.get('order')).toBe('birth_year')
  })

  test('reports the error when the API fails', async () => {
    const { client } = fakeApiClient(() => ({
      status: 500,
      body: { error: 'boom' }
    }))
    const { data, error } = await loadAllPersons(client)
    expect(data).toEqual([])
    expect(error?.message).toBe('boom')
  })
})
