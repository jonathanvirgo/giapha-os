import { describe, expect, test } from 'bun:test'

import {
  canEditCustomEvent,
  CustomEventNotAllowedError,
  deleteCustomEvent,
  saveCustomEvent,
  type CustomEventPayload
} from './customEventMutations'
import { MAX_NAME, MAX_NOTE, TextTooLongError } from './limits'
import { fakeApiClient } from './testing/fakeApiClient'

const payload: CustomEventPayload = {
  name: 'Họp mặt',
  event_date: '2026-12-01',
  location: null,
  content: null
}

describe('canEditCustomEvent', () => {
  test('creator and admin can edit, others cannot', () => {
    expect(canEditCustomEvent({ created_by: 'u1' }, 'u1', false)).toBe(true)
    expect(canEditCustomEvent({ created_by: 'u1' }, 'u2', true)).toBe(true)
    expect(canEditCustomEvent({ created_by: 'u1' }, 'u2', false)).toBe(false)
    expect(canEditCustomEvent({ created_by: null }, null, false)).toBe(false)
  })
})

describe('saveCustomEvent', () => {
  const tooLong: [string, Partial<CustomEventPayload>, string, number][] = [
    ['name', { name: 'a'.repeat(MAX_NAME + 1) }, 'eventName', MAX_NAME],
    ['location', { location: 'b'.repeat(MAX_NOTE + 1) }, 'location', MAX_NOTE],
    ['content', { content: 'c'.repeat(MAX_NOTE + 1) }, 'details', MAX_NOTE]
  ]
  for (const [field, change, label, max] of tooLong) {
    test(`${field} over the backup limit is refused and nothing is saved`, async () => {
      const { client, calls } = fakeApiClient(() => ({
        status: 200,
        body: { data: { id: 'e1' } }
      }))
      const error = await saveCustomEvent(client, {
        ...payload,
        ...change
      }).catch((e) => e)
      expect(error).toBeInstanceOf(TextTooLongError)
      expect(error).toMatchObject({ label, max })
      expect(calls).toHaveLength(0)
    })
  }

  test('update sends PUT /events/:id and succeeds', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { ok: true }
    }))
    await saveCustomEvent(client, payload, 'e1')
    expect(calls[0].method).toBe('PUT')
    expect(calls[0].path).toBe('/events/e1')
  })

  test('update returning 403 or 404 throws CustomEventNotAllowedError', async () => {
    const { client } = fakeApiClient(() => ({
      status: 403,
      body: { error: 'Forbidden', code: 'EVENT_NOT_ALLOWED' }
    }))
    await expect(saveCustomEvent(client, payload, 'e1')).rejects.toBeInstanceOf(
      CustomEventNotAllowedError
    )
  })

  test('server error is rethrown', async () => {
    const { client } = fakeApiClient(() => ({
      status: 500,
      body: { error: 'boom' }
    }))
    await expect(saveCustomEvent(client, payload, 'e1')).rejects.toMatchObject({
      message: 'boom'
    })
  })

  test('insert sends POST /events', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 201,
      body: { data: { id: 'e1' } }
    }))
    await saveCustomEvent(client, payload)
    expect(calls[0].method).toBe('POST')
    expect(calls[0].path).toBe('/events')
  })
})

describe('deleteCustomEvent', () => {
  test('deleted row succeeds', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { ok: true }
    }))
    await deleteCustomEvent(client, 'e1')
    expect(calls[0].method).toBe('DELETE')
    expect(calls[0].path).toBe('/events/e1')
  })

  test('403/404 response throws CustomEventNotAllowedError', async () => {
    const { client } = fakeApiClient(() => ({
      status: 404,
      body: { error: 'Not found' }
    }))
    await expect(deleteCustomEvent(client, 'e1')).rejects.toBeInstanceOf(
      CustomEventNotAllowedError
    )
  })
})
