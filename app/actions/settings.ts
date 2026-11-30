'use server'

import { revalidatePath } from 'next/cache'

import { getApiClient, getProfile } from '@/lib/api/server'
import { isUuid } from '@/utils/uuid'

export async function getDefaultRootId(): Promise<string | null> {
  try {
    const api = await getApiClient()
    const settings = await api.getSettings()
    return settings.default_root_id ?? null
  } catch {
    return null
  }
}

export async function setDefaultRootId(
  personId: string | null
): Promise<{ success: boolean; error?: string }> {
  if (personId !== null && !isUuid(personId)) {
    return { success: false, error: 'ID thành viên không hợp lệ' }
  }

  const profile = await getProfile()
  if (!profile) {
    return { success: false, error: 'Chưa đăng nhập' }
  }

  if (
    !profile.is_active ||
    (profile.role !== 'admin' && profile.role !== 'editor')
  ) {
    return { success: false, error: 'Không có quyền thực hiện' }
  }

  try {
    const api = await getApiClient()
    await api.updateSettings(personId)
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }

  revalidatePath('/dashboard')
  revalidatePath('/dashboard/members')
  return { success: true }
}
