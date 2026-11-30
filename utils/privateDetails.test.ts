import { describe, expect, test } from 'bun:test'

import { fetchPrivateDetails } from '@/utils/privateDetails'
import { fakeApiClient } from '@/utils/testing/fakeApiClient'

describe('fetchPrivateDetails', () => {
  test('returns the stored row', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { data: { phone_number: '0901' } }
    }))
    expect(await fetchPrivateDetails(client, 'p1')).toEqual({
      phone_number: '0901'
    })
    expect(calls[0].method).toBe('GET')
    expect(calls[0].path).toBe('/persons/p1/private')
  })

  test('no row is null, not an error', async () => {
    const { client } = fakeApiClient(() => ({
      status: 200,
      body: { data: null }
    }))
    expect(await fetchPrivateDetails(client, 'p1')).toBeNull()
  })

  test('a failed read throws instead of looking empty', async () => {
    const { client } = fakeApiClient(() => ({
      status: 500,
      body: { error: 'network down' }
    }))
    await expect(fetchPrivateDetails(client, 'p1')).rejects.toMatchObject({
      message: 'network down'
    })
  })
})
