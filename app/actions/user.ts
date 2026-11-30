'use server'

import { revalidatePath } from 'next/cache'

import { getApiClient, getIsAdmin } from '@/lib/api/server'
import { ApiError } from '@/lib/api/types'
import { getServerTranslations } from '@/lib/i18n/server'
import { UserRole } from '@/types'
import {
  knownUserAdminErrorKey,
  UserAdminAction,
  UserAdminDatabaseError,
  userAdminErrorKey
} from '@/utils/userAdminErrors'

export async function notifyAdminIfAccountPending(): Promise<void> {
  try {
    const api = await getApiClient()
    await api.notifyPending()
  } catch (error) {
    console.error('Cannot notify administrators of a pending account:', error)
  }
}

const MIN_PASSWORD_LENGTH = 8

type UserAdminResult = { error?: string; success?: boolean }
type Translate = Awaited<ReturnType<typeof getServerTranslations>>['t']

async function checkAdmin() {
  const [isAdmin, { t }] = await Promise.all([
    getIsAdmin(),
    getServerTranslations()
  ])
  return { isAdmin, t }
}

function toDbError(err: unknown): UserAdminDatabaseError {
  if (err instanceof ApiError) {
    return { code: err.code, message: err.message }
  }
  return { message: err instanceof Error ? err.message : String(err) }
}

function failure(
  t: Translate,
  action: UserAdminAction,
  err: unknown,
  logMessage: string
): UserAdminResult {
  const dbErr = toDbError(err)
  if (!knownUserAdminErrorKey(dbErr)) {
    console.error(logMessage, err)
  }
  return { error: t(userAdminErrorKey(action, dbErr)) }
}

export async function changeUserRole(
  userId: string,
  newRole: UserRole
): Promise<UserAdminResult> {
  const { isAdmin, t } = await checkAdmin()
  if (!isAdmin) return { error: t('userAdminAccessDenied') }

  try {
    const api = await getApiClient()
    await api.setUserRole(userId, newRole)
  } catch (error) {
    return failure(t, 'role', error, 'Failed to change user role:')
  }

  revalidatePath('/dashboard/users')
  return { success: true }
}

export async function deleteUser(userId: string): Promise<UserAdminResult> {
  const { isAdmin, t } = await checkAdmin()
  if (!isAdmin) return { error: t('userAdminAccessDenied') }

  try {
    const api = await getApiClient()
    await api.deleteUser(userId)
  } catch (error) {
    return failure(t, 'delete', error, 'Failed to delete user:')
  }

  revalidatePath('/dashboard/users')
  return { success: true }
}

export async function adminCreateUser(
  formData: FormData
): Promise<UserAdminResult> {
  const { isAdmin, t } = await checkAdmin()
  if (!isAdmin) return { error: t('userAdminAccessDenied') }

  const email = formData.get('email')?.toString()
  const password = formData.get('password')?.toString()
  const role = formData.get('role')?.toString() || 'member'

  if (role !== 'admin' && role !== 'editor' && role !== 'member') {
    return { error: t('invalidUserRole') }
  }

  const isActiveStr = formData.get('is_active')?.toString()
  const isActive = isActiveStr === 'false' ? false : true

  if (!email || !password) {
    return { error: t('emailPasswordRequired') }
  }

  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: t('userAdminPasswordTooShort') }
  }

  try {
    const api = await getApiClient()
    await api.createAdminUser({ email, password, role, is_active: isActive })
  } catch (error) {
    return failure(t, 'create', error, 'Failed to create user:')
  }

  revalidatePath('/dashboard/users')
  return { success: true }
}

export async function toggleUserStatus(
  userId: string,
  newStatus: boolean
): Promise<UserAdminResult> {
  const { isAdmin, t } = await checkAdmin()
  if (!isAdmin) return { error: t('userAdminAccessDenied') }

  try {
    const api = await getApiClient()
    await api.setUserStatus(userId, newStatus)
  } catch (error) {
    return failure(t, 'status', error, 'Failed to change user status:')
  }

  revalidatePath('/dashboard/users')
  return { success: true }
}
