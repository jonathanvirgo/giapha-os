'use server'

import { apiBaseUrl } from '@/lib/api/config'
import { createPublicServerClient, getIsAdmin } from '@/lib/api/server'
import { getServerTranslations } from '@/lib/i18n/server'
import packageJson from '@/package.json'

export interface MigrationStatus {
  configured: boolean
  databaseReachable: boolean
  error?: string
  source: SourceVersionStatus
  migrations: Array<{
    id: string
    file: string
    appliedAt: string | null
  }>
}

export type SourceVersionState = 'current' | 'outdated' | 'unknown'

export interface SourceVersionStatus {
  state: SourceVersionState
  currentVersion: string | null
  latestVersion: string | null
  readmeUrl: string
  error?: string
}

export async function getSourceVersionStatus(): Promise<SourceVersionStatus> {
  const currentVersionLabel =
    typeof packageJson.version === 'string' ? packageJson.version : null
  return {
    state: 'current',
    currentVersion: currentVersionLabel,
    latestVersion: currentVersionLabel,
    readmeUrl: 'https://github.com/jonathanvirgo/giapha-os'
  }
}

export async function getMigrationStatus(): Promise<MigrationStatus> {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  const configured = Boolean(apiBaseUrl())
  const source = await getSourceVersionStatus()

  if (!isAdmin) {
    return {
      configured,
      databaseReachable: false,
      error: t('migrationAccessDenied'),
      source,
      migrations: []
    }
  }

  if (!configured) {
    return {
      configured: false,
      databaseReachable: false,
      error: t('databaseConfigMissing'),
      source,
      migrations: []
    }
  }

  try {
    const health = await createPublicServerClient().health()
    const ok = health.status === 'ok' && health.schemaReady
    return {
      configured: true,
      databaseReachable: ok,
      source,
      migrations: [
        {
          id: 'mysql-auto-schema',
          file: 'Unified Go API MySQL Auto-Migration (giapha.EnsureTables)',
          appliedAt: ok ? new Date().toISOString() : null
        }
      ],
      ...(ok ? {} : { error: t('migrationStatusError') })
    }
  } catch {
    return {
      configured: true,
      databaseReachable: false,
      error: t('migrationStatusError'),
      source,
      migrations: []
    }
  }
}

export async function runPendingMigrations() {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  if (!isAdmin) return { success: false, error: t('migrationAccessDenied') }

  try {
    const health = await createPublicServerClient().health()
    if (health.status === 'ok' && health.schemaReady) {
      return {
        success: true,
        applied: [],
        message: t('databaseAlreadyCurrent')
      }
    }
    return { success: false, error: t('migrationRunError') }
  } catch {
    return { success: false, error: t('migrationRunError') }
  }
}

export async function installDatabase(): Promise<
  { success: true } | { success: false; error: string }
> {
  const { t } = await getServerTranslations()
  if (!apiBaseUrl()) {
    return { success: false, error: t('databaseConfigMissing') }
  }
  try {
    const health = await createPublicServerClient().health()
    if (health.status === 'ok' && health.schemaReady) {
      return { success: true }
    }
    return { success: false, error: t('setupInstallError') }
  } catch {
    return { success: false, error: t('setupInstallError') }
  }
}
