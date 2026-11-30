'use server'

import { revalidatePath } from 'next/cache'

import { getApiClient, getIsAdmin } from '@/lib/api/server'
import { getServerTranslations } from '@/lib/i18n/server'
import { remapImportIds } from '@/utils/appendImport'
import {
  BACKUP_VERSION,
  buildRestorePayload,
  toCustomEventExport,
  toPersonExport,
  validateImportPayload,
  type BackupPayload,
  type ImportPayload
} from '@/utils/backupPayload'
import { filterBranch } from '@/utils/branchExport'

export async function exportData(
  exportRootId?: string
): Promise<BackupPayload | { error: string }> {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  if (!isAdmin) {
    return { error: t('dataAccessDenied') }
  }

  try {
    const api = await getApiClient()
    const raw = await api.exportData()

    const allPersons = raw.persons.map(toPersonExport)
    const allRels = raw.relationships
    const allPrivateDetails = raw.person_details_private
    const allCustomEvents = raw.custom_events.map(toCustomEventExport)
    const allGalleryTags = raw.gallery_item_persons ?? []

    const {
      persons: exportPersons,
      relationships: exportRels,
      details: exportPrivateDetails
    } = filterBranch(
      {
        persons: allPersons,
        relationships: allRels,
        details: allPrivateDetails
      },
      exportRootId
    )
    const exportedIds = new Set(exportPersons.map((p) => p.id))
    const exportGalleryTags = allGalleryTags.filter((tag) =>
      exportedIds.has(tag.person_id)
    )

    return {
      version: BACKUP_VERSION,
      timestamp: new Date().toISOString(),
      persons: exportPersons,
      relationships: exportRels,
      person_details_private: exportPrivateDetails,
      custom_events: allCustomEvents,
      gallery_item_persons: exportGalleryTags
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return { error: t('loadDataError', { error: message }) }
  }
}

export async function importData(importPayload: ImportPayload) {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  if (!isAdmin) {
    return { error: t('dataAccessDenied') }
  }

  const validationError = validateImportPayload(importPayload, t)
  if (validationError) return { error: validationError }

  try {
    const api = await getApiClient()
    const payload = buildRestorePayload(importPayload)
    const imported = await api.restoreBackup(payload)

    revalidatePath('/dashboard')
    revalidatePath('/dashboard/members')
    revalidatePath('/dashboard/data')

    return { success: true, imported }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { error: t('restoreTransactionError', { error: message }) }
  }
}

export async function appendImportData(importPayload: ImportPayload) {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  if (!isAdmin) {
    return { error: t('dataAccessDenied') }
  }

  const validationError = validateImportPayload(importPayload, t)
  if (validationError) return { error: validationError }

  try {
    const api = await getApiClient()
    const payload = buildRestorePayload(remapImportIds(importPayload))
    const imported = await api.appendImport(payload)

    revalidatePath('/dashboard')
    revalidatePath('/dashboard/members')
    revalidatePath('/dashboard/data')

    return { success: true, imported }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { error: t('appendImportError', { error: message }) }
  }
}
