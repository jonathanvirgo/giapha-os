import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import { getMessages } from '@/lib/i18n/messages'
import { mockApiServer } from '@/utils/testing/mockApiServer'

import { knownUserAdminErrorKey, userAdminErrorKey } from './userAdminErrors'

const vi = getMessages('vi')

describe('userAdminErrorKey', () => {
  test.each([
    ['Access denied.', 'userAdminAccessDenied'],
    ['Cannot change your own role.', 'userAdminOwnRole'],
    ['Cannot remove the last active administrator.', 'userAdminLastAdminRole'],
    ['Cannot delete yourself.', 'userAdminDeleteSelf'],
    [
      'Cannot delete the last active administrator.',
      'userAdminLastAdminDelete'
    ],
    ['Invalid email.', 'userAdminInvalidEmail'],
    ['Password must be at least 8 characters.', 'userAdminPasswordTooShort'],
    ['Cannot change your own active status.', 'userAdminOwnStatus'],
    [
      'Cannot deactivate the last active administrator.',
      'userAdminLastAdminDeactivate'
    ]
  ] as const)('maps "%s" to %s', (message, key) => {
    expect(userAdminErrorKey('role', { code: 'P0001', message })).toBe(key)
    expect(vi[key]).not.toContain(message)
  })

  test('maps error codes for missing privileges and taken emails', () => {
    expect(
      userAdminErrorKey('status', {
        code: '42501',
        message: 'permission denied for function set_user_active_status'
      })
    ).toBe('userAdminAccessDenied')
    expect(
      userAdminErrorKey('create', {
        code: '23505',
        message: 'duplicate key value violates unique constraint'
      })
    ).toBe('userAdminEmailTaken')
  })

  test('falls back to the generic message of each action', () => {
    const error = { code: 'XX000', message: 'connection reset' }
    expect(knownUserAdminErrorKey(error)).toBeNull()
    expect(userAdminErrorKey('role', error)).toBe('adminUnknownRoleError')
    expect(userAdminErrorKey('status', error)).toBe('adminUnknownStatusError')
    expect(userAdminErrorKey('delete', error)).toBe('adminUnknownDeleteError')
    expect(userAdminErrorKey('create', error)).toBe('adminUnknownCreateError')
    expect(userAdminErrorKey('create', {})).toBe('adminUnknownCreateError')
  })
})

const {
  adminCreateUser,
  changeUserRole,
  deleteUser,
  notifyAdminIfAccountPending,
  toggleUserStatus
} = await import('@/app/actions/user')

function createForm() {
  const form = new FormData()
  form.set('email', 'new@example.com')
  form.set('password', 'secret-password')
  form.set('role', 'member')
  return form
}

const actions = {
  changeUserRole: () => changeUserRole('user-1', 'editor'),
  deleteUser: () => deleteUser('user-1'),
  toggleUserStatus: () => toggleUserStatus('user-1', false),
  adminCreateUser: () => adminCreateUser(createForm())
}

describe('user management actions', () => {
  beforeEach(() => {
    mockApiServer.reset()
    mockApiServer.handler = () => ({
      status: 200,
      body: { ok: true, id: 'u-new' }
    })
  })

  test.each(Object.entries(actions))(
    '%s refuses a non-admin without calling the API',
    async (_name, run) => {
      expect(await run()).toEqual({ error: vi.userAdminAccessDenied })
      expect(mockApiServer.calls).toHaveLength(0)
      expect(mockApiServer.revalidatePath).not.toHaveBeenCalled()
    }
  )

  test.each(Object.entries(actions))(
    '%s runs for an admin',
    async (_name, run) => {
      mockApiServer.isAdmin = true
      expect(await run()).toEqual({ success: true })
      expect(mockApiServer.calls).toHaveLength(1)
      expect(mockApiServer.revalidatePath).toHaveBeenCalledWith(
        '/dashboard/users'
      )
    }
  )

  test('adminCreateUser refuses a password under 8 characters before the API', async () => {
    mockApiServer.isAdmin = true
    const short = createForm()
    short.set('password', '1234567')
    expect(await adminCreateUser(short)).toEqual({
      error: vi.userAdminPasswordTooShort
    })
    expect(mockApiServer.calls).toHaveLength(0)

    const exact = createForm()
    exact.set('password', '12345678')
    expect(await adminCreateUser(exact)).toEqual({ success: true })
    expect(mockApiServer.calls).toHaveLength(1)
  })

  test('sends expected payloads to the Go API admin endpoints', async () => {
    mockApiServer.isAdmin = true
    await changeUserRole('user-1', 'editor')
    expect(mockApiServer.calls[0]).toMatchObject({
      method: 'PUT',
      path: '/admin/users/user-1/role',
      body: { role: 'editor' }
    })

    await adminCreateUser(createForm())
    expect(mockApiServer.calls[1]).toMatchObject({
      method: 'POST',
      path: '/admin/users',
      body: {
        email: 'new@example.com',
        password: 'secret-password',
        role: 'member',
        is_active: true
      }
    })
  })

  test('translates the last admin error instead of showing it raw', async () => {
    mockApiServer.isAdmin = true
    mockApiServer.handler = () => ({
      status: 400,
      body: {
        code: 'P0001',
        error: 'Cannot remove the last active administrator.'
      }
    })
    expect(await changeUserRole('admin-1', 'member')).toEqual({
      error: vi.userAdminLastAdminRole
    })
    expect(mockApiServer.revalidatePath).not.toHaveBeenCalled()
  })

  test('shows the generic message and logs an unknown error', async () => {
    mockApiServer.isAdmin = true
    mockApiServer.handler = () => ({
      status: 500,
      body: { code: 'XX000', error: 'connection reset' }
    })
    const consoleError = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await deleteUser('user-1')).toEqual({
        error: vi.adminUnknownDeleteError
      })
      expect(consoleError).toHaveBeenCalledTimes(1)
    } finally {
      consoleError.mockRestore()
    }
  })
})

describe('notifyAdminIfAccountPending', () => {
  let consoleError: ReturnType<typeof spyOn>

  beforeEach(() => {
    mockApiServer.reset()
    mockApiServer.handler = () => ({ status: 200, body: { sent: true } })
    consoleError = spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    consoleError.mockRestore()
  })

  test('calls POST /auth/notify-pending on the Go API', async () => {
    await notifyAdminIfAccountPending()
    expect(mockApiServer.calls).toHaveLength(1)
    expect(mockApiServer.calls[0].method).toBe('POST')
    expect(mockApiServer.calls[0].path).toBe('/auth/notify-pending')
  })

  test('never throws, so a failure cannot block the sign-in', async () => {
    mockApiServer.handler = () => ({
      status: 500,
      body: { error: 'network down' }
    })
    expect(await notifyAdminIfAccountPending()).toBeUndefined()
    expect(consoleError).toHaveBeenCalled()
  })
})
