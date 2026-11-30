import { beforeEach, describe, expect, mock, test } from 'bun:test'

import type { TranslationKey, TranslationValues } from '@/lib/i18n/messages'
import { Person } from '@/types'
import type { MemberFormFields } from '@/utils/memberFormHelpers'
import {
  fakeApiClient,
  type FakeApiRequest,
  type FakeApiResponse
} from '@/utils/testing/fakeApiClient'

let generationResult: () => Promise<{
  error?: string
  success?: boolean
}> = async () => ({ success: true })
const updateDescendantGenerationsAction = mock(
  (personId: string, delta: number) => {
    void personId
    void delta
    return generationResult()
  }
)

mock.module('@/app/actions/member', () => ({
  updateDescendantGenerationsAction
}))

const { InvalidAvatarError, LaterStepError, saveMember, submitMemberForm } =
  await import('./memberForm')
const { PersonChangedError, PersonNotUpdatedError } =
  await import('./writeErrors')

const initialData = {
  id: 'person-1',
  full_name: 'Nguyễn Văn An',
  generation: 3,
  avatar_url: null,
  updated_at: '2026-10-01T00:00:00Z'
} as unknown as Person

const fields: MemberFormFields = {
  fullName: 'Nguyễn Văn An',
  gender: 'male',
  birthYear: 1950,
  birthMonth: '',
  birthDay: '',
  deathYear: '',
  deathMonth: '',
  deathDay: '',
  deathLunarYear: '',
  deathLunarMonth: '',
  deathLunarDay: '',
  isDeceased: false,
  isInLaw: false,
  birthOrder: '',
  generation: 4,
  otherNames: '',
  note: '',
  burialPlace: ''
}

const emptyDeath = {
  day: '' as const,
  month: '' as const,
  year: '' as const,
  lunarDay: '' as const,
  lunarMonth: '' as const,
  lunarYear: '' as const
}

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d
])

const ok = (req: FakeApiRequest): FakeApiResponse => {
  if (req.path === '/persons' && req.method === 'POST') {
    return {
      status: 201,
      body: {
        data: {
          id: 'person-new',
          full_name: 'Nguyễn Văn An',
          updated_at: '2026-10-02T00:00:00Z'
        }
      }
    }
  }
  if (req.path.startsWith('/persons/') && req.method === 'PUT') {
    if (req.path.endsWith('/private')) {
      return { status: 200, body: { ok: true } }
    }
    return {
      status: 200,
      body: {
        data: {
          id: 'person-1',
          full_name: 'Nguyễn Văn An',
          updated_at: '2026-10-02T00:00:00Z'
        }
      }
    }
  }
  if (req.path === '/upload/avatar' && req.method === 'POST') {
    return {
      status: 200,
      body: {
        url: 'https://cdn.example/avatar.png',
        path: 'https://cdn.example/avatar.png',
        provider: 'cloudinary'
      }
    }
  }
  return { status: 200, body: { data: [] } }
}

function saveOptions(respond: (req: FakeApiRequest) => FakeApiResponse = ok) {
  const { client, calls } = fakeApiClient(respond)
  return {
    calls,
    options: {
      api: client,
      isEditing: true,
      initialData,
      fields,
      deathValues: emptyDeath,
      avatarUrl: '',
      avatarFile: null,
      removeExistingAvatar: false,
      isAdmin: false,
      privateFields: { phoneNumber: '', occupation: '', currentResidence: '' },
      hasGenerationChanged: true,
      updateDescendantGenerations: true
    }
  }
}

beforeEach(() => {
  generationResult = async () => ({ success: true })
  updateDescendantGenerationsAction.mockClear()
})

describe('saveMember', () => {
  const emptyPrivate = { phoneNumber: '', occupation: '', currentResidence: '' }
  const privateCalls = (calls: FakeApiRequest[]) =>
    calls.filter((c) => c.path.endsWith('/private'))

  test('emptied private fields delete the stored row when it was read', async () => {
    const { options, calls } = saveOptions()
    await saveMember({ ...options, isAdmin: true, privateFields: emptyPrivate })
    expect(privateCalls(calls).map((c) => c.method)).toEqual(['DELETE'])
  })

  test('private fields that could not be read are left alone', async () => {
    const { options, calls } = saveOptions()
    await saveMember({
      ...options,
      isAdmin: true,
      privateLoaded: false,
      privateFields: emptyPrivate
    })
    expect(privateCalls(calls)).toEqual([])
  })

  test('shifts descendant generations by the change', async () => {
    const { options } = saveOptions()
    const res = await saveMember(options)
    expect(res.generationUpdateError).toBeNull()
    expect(updateDescendantGenerationsAction).toHaveBeenCalledWith(
      'person-1',
      1
    )
  })

  test('a failed generation update is returned, not swallowed', async () => {
    generationResult = async () => ({ error: 'generation boom' })
    const { options } = saveOptions()
    const res = await saveMember(options)
    expect(res.generationUpdateError).toBe('generation boom')
  })

  test('a thrown generation update is returned as well', async () => {
    generationResult = async () => {
      throw new Error('network lost')
    }
    const { options } = saveOptions()
    const res = await saveMember(options)
    expect(res.generationUpdateError).toBe('network lost')
  })

  test('a failed person update throws before touching descendants', async () => {
    const { options } = saveOptions(() => ({
      status: 500,
      body: { error: 'db error' }
    }))
    await expect(saveMember(options)).rejects.toMatchObject({
      message: 'db error'
    })
    expect(updateDescendantGenerationsAction).not.toHaveBeenCalled()
  })
})

describe('saveMember conflict and permission handling', () => {
  test('403/404 update throws PersonNotUpdatedError', async () => {
    const { options } = saveOptions(() => ({
      status: 403,
      body: { error: 'Forbidden', code: 'PERSON_NOT_UPDATED' }
    }))
    await expect(saveMember(options)).rejects.toBeInstanceOf(
      PersonNotUpdatedError
    )
  })

  test('409 PERSON_CHANGED throws PersonChangedError and sends expected_updated_at', async () => {
    const { options, calls } = saveOptions(() => ({
      status: 409,
      body: { error: 'Changed', code: 'PERSON_CHANGED' }
    }))
    await expect(saveMember(options)).rejects.toBeInstanceOf(PersonChangedError)
    expect(calls[0].body).toMatchObject({
      expected_updated_at: '2026-10-01T00:00:00Z'
    })
    expect(calls).toHaveLength(1)
  })

  test('avatar upload on a new member warns instead of failing if upload fails', async () => {
    const { options } = saveOptions((req) => {
      if (req.path === '/upload/avatar') {
        return { status: 500, body: { error: 'upload down' } }
      }
      return ok(req)
    })
    const res = await saveMember({
      ...options,
      isEditing: false,
      initialData: undefined,
      avatarFile: new File([PNG_BYTES], 'a.png', { type: 'image/png' }),
      hasGenerationChanged: false
    })
    expect(res.personId).toBe('person-new')
    expect(res.warnings).toEqual(['upload down'])
  })

  test('avatar upload failure on edit throws LaterStepError with savedUpdatedAt', async () => {
    const { options } = saveOptions((req) => {
      if (req.path === '/upload/avatar') {
        return { status: 500, body: { error: 'upload down' } }
      }
      return ok(req)
    })
    const err = await saveMember({
      ...options,
      avatarFile: new File([PNG_BYTES], 'a.png', { type: 'image/png' })
    }).catch((e) => e)
    expect(err).toBeInstanceOf(LaterStepError)
    expect(err.savedUpdatedAt).toBe('2026-10-02T00:00:00Z')
  })

  test('a text file renamed to .jpg is rejected before anything is saved', async () => {
    const { options, calls } = saveOptions()
    await expect(
      saveMember({
        ...options,
        avatarFile: new File(['not an image'], 'a.jpg', { type: 'image/jpeg' })
      })
    ).rejects.toBeInstanceOf(InvalidAvatarError)
    expect(calls).toHaveLength(0)
  })
})

describe('submitMemberForm', () => {
  const t = (key: TranslationKey, values?: TranslationValues) =>
    values ? `${key}:${JSON.stringify(values)}` : key

  function makeContext(
    respond: (req: FakeApiRequest) => FakeApiResponse = ok,
    overrides: Record<string, unknown> = {}
  ) {
    const { client, calls } = fakeApiClient(respond)
    const state = {
      loading: false,
      error: null as string | null,
      warning: null as { message: string; personId: string } | null,
      confirmation: null as string | null,
      changed: false,
      pushed: [] as string[],
      refreshed: 0,
      updatedAt: null as string | null
    }
    const ctx = {
      api: client,
      router: {
        push: (url: string) => state.pushed.push(url),
        refresh: () => {
          state.refreshed++
        }
      },
      t,
      isEditing: true,
      initialData: {
        ...initialData,
        birth_year: 1950,
        birth_month: null,
        birth_day: null,
        death_year: null,
        death_month: null,
        death_day: null,
        gender: 'male'
      } as unknown as Person,
      fields,
      death: {
        currentValues: {
          day: '' as const,
          month: '' as const,
          year: '' as const,
          lunarDay: '' as const,
          lunarMonth: '' as const,
          lunarYear: '' as const
        },
        deathYear: '' as const,
        deathMonth: '' as const,
        deathDay: '' as const,
        deathLunarYear: '' as const,
        deathLunarMonth: '' as const,
        deathLunarDay: '' as const
      },
      birthYear: 1950 as number | '',
      birthMonth: '' as number | '',
      birthDay: '' as number | '',
      isDeceased: false,
      isInLaw: false,
      birthOrder: '' as number | '',
      generation: 4 as number | '',
      otherNames: '',
      note: '',
      avatarUrl: '',
      avatarFile: null as File | null,
      removeExistingAvatar: false,
      isAdmin: false,
      privateFields: { phoneNumber: '', occupation: '', currentResidence: '' },
      hasGenerationChanged: false,
      updateDescendantGenerations: false,
      setLoading: (v: boolean) => {
        state.loading = v
      },
      setError: (v: string | null) => {
        state.error = v
      },
      setWarning: (v: { message: string; personId: string } | null) => {
        state.warning = v
      },
      setConfirmation: (v: string | null) => {
        state.confirmation = v
      },
      setChanged: (v: boolean) => {
        state.changed = v
      },
      onUpdated: (v: string) => {
        state.updatedAt = v
      },
      ...overrides
    }
    return { ctx, state, calls }
  }

  test('navigates to the member after a clean save', async () => {
    const { ctx, state } = makeContext()
    await submitMemberForm(ctx)
    expect(state.error).toBeNull()
    expect(state.pushed).toEqual(['/dashboard/members/person-1'])
  })

  test('shows personChanged and flags conflict on 409', async () => {
    const origErr = console.error
    console.error = () => {}
    try {
      const { ctx, state } = makeContext(() => ({
        status: 409,
        body: { error: 'Changed', code: 'PERSON_CHANGED' }
      }))
      await submitMemberForm(ctx)
      expect(state.error).toBe('personChanged')
      expect(state.changed).toBe(true)
    } finally {
      console.error = origErr
    }
  })

  test('a possible duplicate asks confirmation first, then creates when confirmed', async () => {
    const dupRespond = (req: FakeApiRequest): FakeApiResponse => {
      if (req.path === '/persons' && req.method === 'GET') {
        return {
          status: 200,
          body: {
            data: [
              { id: 'dup-1', full_name: 'Nguyễn Văn An', birth_year: 1950 }
            ]
          }
        }
      }
      return ok(req)
    }

    const first = makeContext(dupRespond, {
      isEditing: false,
      initialData: undefined
    })
    await submitMemberForm(first.ctx)
    expect(first.state.confirmation).toContain('memberPossibleDuplicate')
    expect(first.calls.some((c) => c.method === 'POST')).toBe(false)

    const second = makeContext(dupRespond, {
      isEditing: false,
      initialData: undefined,
      confirmed: true
    })
    await submitMemberForm(second.ctx)
    expect(second.state.pushed).toEqual(['/dashboard/members/person-new'])
  })

  test('refuses a birth date before a parent without saving', async () => {
    const { ctx, state, calls } = makeContext(
      (req) => {
        if (req.path === '/relationships') {
          return {
            status: 200,
            body: {
              data: [
                {
                  id: 'r1',
                  type: 'biological_child',
                  person_a: 'dad',
                  person_b: 'person-1'
                }
              ]
            }
          }
        }
        if (req.path === '/persons' && req.method === 'GET') {
          return {
            status: 200,
            body: {
              data: [
                {
                  id: 'dad',
                  full_name: 'Bố',
                  gender: 'male',
                  birth_year: 1960
                }
              ]
            }
          }
        }
        return ok(req)
      },
      { birthYear: 1940 }
    )
    await submitMemberForm(ctx)
    expect(state.error).toContain('memberBornBeforeParent')
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })
})
