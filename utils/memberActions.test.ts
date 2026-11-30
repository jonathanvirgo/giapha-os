import { beforeEach, describe, expect, test } from 'bun:test'

import { getMessages } from '@/lib/i18n/messages'
import type { Profile } from '@/types'
import { mockApiServer } from '@/utils/testing/mockApiServer'

const vi = getMessages('vi')
const MEMBER_ID = '11111111-1111-4111-8111-111111111111'

// The query string loads the real module even when utils/memberFormSubmit.test.ts
// has mocked '@/app/actions/member'.
const realActions = '../app/actions/member.ts?real'
const { deleteMemberProfile, updateDescendantGenerationsAction } =
  (await import(realActions)) as typeof import('@/app/actions/member')

beforeEach(() => {
  mockApiServer.reset()
  mockApiServer.user = { id: 'u1', email: 'editor@example.com' }
  mockApiServer.profile = { role: 'editor', is_active: true }
  mockApiServer.handler = () => ({ status: 200, body: { data: [] } })
})

const writers = {
  deleteMemberProfile: () => deleteMemberProfile(MEMBER_ID),
  updateDescendantGenerationsAction: () =>
    updateDescendantGenerationsAction(MEMBER_ID, 1)
}

describe('member write actions', () => {
  test.each(Object.entries(writers))(
    '%s refuses a signed-out visitor before calling the API',
    async (_name, run) => {
      mockApiServer.user = null
      const result = (await run()) as { error?: string }
      expect(result.error).toBeDefined()
      expect(mockApiServer.apiClientRequests).toBe(0)
      expect(mockApiServer.calls).toEqual([])
    }
  )

  test.each(Object.entries(writers))(
    '%s refuses a member, a viewer and an inactive editor',
    async (_name, run) => {
      for (const p of [
        null,
        { role: 'member', is_active: true },
        { role: 'editor', is_active: false },
        { role: 'admin', is_active: false }
      ] as Array<Partial<Profile> | null>) {
        mockApiServer.profile = p
        const result = (await run()) as { error?: string }
        expect(result.error).toBeDefined()
      }
      expect(mockApiServer.calls).toEqual([])
      expect(mockApiServer.revalidatePath).not.toHaveBeenCalled()
      expect(mockApiServer.redirect).not.toHaveBeenCalled()
    }
  )
})

describe('deleteMemberProfile', () => {
  test('refuses an id that is not a UUID', async () => {
    expect(await deleteMemberProfile('1; drop table persons')).toEqual({
      error: vi.invalidProfile
    })
    expect(mockApiServer.calls).toEqual([])
  })

  test('keeps a member who still has relationships (409 MEMBER_HAS_RELATIONSHIPS)', async () => {
    mockApiServer.handler = () => ({
      status: 409,
      body: { error: 'Has relationships', code: 'MEMBER_HAS_RELATIONSHIPS' }
    })
    expect(await deleteMemberProfile(MEMBER_ID)).toEqual({
      error: vi.memberHasRelationships
    })
    expect(mockApiServer.redirect).not.toHaveBeenCalled()
  })

  test('reports 403 / PERSON_NOT_DELETED as access denied', async () => {
    mockApiServer.handler = () => ({
      status: 403,
      body: { error: 'Forbidden', code: 'PERSON_NOT_DELETED' }
    })
    expect(await deleteMemberProfile(MEMBER_ID)).toEqual({
      error: vi.memberDeleteAccessDenied
    })
    expect(mockApiServer.redirect).not.toHaveBeenCalled()
  })

  test('reports a failed delete', async () => {
    mockApiServer.handler = () => ({
      status: 500,
      body: { error: 'boom' }
    })
    const original = console.error
    console.error = () => {}
    try {
      expect(await deleteMemberProfile(MEMBER_ID)).toEqual({
        error: vi.memberDeleteError
      })
    } finally {
      console.error = original
    }
    expect(mockApiServer.redirect).not.toHaveBeenCalled()
  })

  test('deletes the member and goes back to the list', async () => {
    mockApiServer.handler = () => ({ status: 200, body: { ok: true } })
    await expect(deleteMemberProfile(MEMBER_ID)).rejects.toThrow(
      'NEXT_REDIRECT /dashboard/members'
    )
    expect(mockApiServer.calls[0]).toMatchObject({
      method: 'DELETE',
      path: `/persons/${MEMBER_ID}`
    })
    expect(mockApiServer.revalidatePath).toHaveBeenCalledWith(
      '/dashboard/members'
    )
  })
})

describe('updateDescendantGenerationsAction', () => {
  test('refuses an id that is not a UUID', async () => {
    expect(await updateDescendantGenerationsAction('x', 1)).toEqual({
      error: vi.invalidProfile
    })
  })

  test.each([1.5, 101, -101, Number.NaN])(
    'refuses a delta of %s',
    async (delta) => {
      expect(await updateDescendantGenerationsAction(MEMBER_ID, delta)).toEqual(
        { error: vi.invalidGenerationDelta }
      )
      expect(mockApiServer.calls).toEqual([])
    }
  )

  test('a delta of 0 changes nothing', async () => {
    expect(await updateDescendantGenerationsAction(MEMBER_ID, 0)).toEqual({
      success: true
    })
    expect(mockApiServer.calls).toEqual([])
  })

  test('reports a failed relationship load and writes nothing', async () => {
    const original = console.error
    console.error = () => {}
    mockApiServer.handler = () => ({ status: 500, body: { error: 'down' } })
    try {
      expect(await updateDescendantGenerationsAction(MEMBER_ID, 1)).toEqual({
        error: vi.relationshipsFetchError
      })
    } finally {
      console.error = original
    }
    expect(mockApiServer.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  test('updates descendant generations atomically via POST /persons/generations', async () => {
    const childId = '22222222-2222-4222-8222-222222222222'
    mockApiServer.handler = (req) => {
      if (req.path === '/relationships') {
        return {
          status: 200,
          body: {
            data: [
              {
                id: 'r1',
                type: 'biological_child',
                person_a: MEMBER_ID,
                person_b: childId
              }
            ]
          }
        }
      }
      if (req.path === '/persons') {
        return {
          status: 200,
          body: { data: [{ id: childId, generation: 2 }] }
        }
      }
      if (req.path === '/persons/generations' && req.method === 'POST') {
        return { status: 200, body: { updated: 1 } }
      }
      return { status: 200, body: {} }
    }

    expect(await updateDescendantGenerationsAction(MEMBER_ID, 1)).toEqual({
      success: true
    })
    const post = mockApiServer.calls.find(
      (c) => c.path === '/persons/generations'
    )
    expect(post?.body).toEqual({
      updates: [{ id: childId, generation: 3 }]
    })
  })
})
