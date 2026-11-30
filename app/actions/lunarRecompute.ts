'use server'

import { revalidatePath } from 'next/cache'

import { getApiClient, getIsAdmin } from '@/lib/api/server'
import { getServerTranslations } from '@/lib/i18n/server'
import {
  findLunarMismatches,
  parseRecomputeIds,
  type LunarRecomputeRow,
  type LunarRecomputeSource
} from '@/utils/lunarRecompute'

export interface LunarRecomputeApplyResult {
  updated: number
  skipped: number
  failed: number
}

export async function previewLunarRecompute(): Promise<
  { rows: LunarRecomputeRow[] } | { error: string }
> {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  if (!isAdmin) return { error: t('dataAccessDenied') }

  try {
    const api = await getApiClient()
    const data = await api.listPersons({ lunarOnly: true, order: 'id' })
    return {
      rows: findLunarMismatches(data as unknown as LunarRecomputeSource[]).sort(
        (a, b) => a.fullName.localeCompare(b.fullName, 'vi')
      )
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

export async function applyLunarRecompute(
  ids: string[]
): Promise<LunarRecomputeApplyResult | { error: string }> {
  const [{ t }, isAdmin] = await Promise.all([
    getServerTranslations(),
    getIsAdmin()
  ])
  if (!isAdmin) return { error: t('dataAccessDenied') }

  const validIds = parseRecomputeIds(ids)
  if (!validIds) return { error: t('lunarRecomputeInvalidSelection') }

  try {
    const api = await getApiClient()
    const sources = await api.listPersons({ ids: validIds })
    const rows = findLunarMismatches(
      sources as unknown as LunarRecomputeSource[]
    )
    if (rows.length === 0) {
      return { updated: 0, failed: 0, skipped: validIds.length }
    }

    const result = await api.lunarRecompute(
      rows.map((row) => ({
        id: row.id,
        death_year: row.solar.year,
        death_month: row.solar.month,
        death_day: row.solar.day,
        stored_lunar_year: row.stored.year,
        stored_lunar_month: row.stored.month,
        stored_lunar_day: row.stored.day,
        new_lunar_year: row.recomputed.year,
        new_lunar_month: row.recomputed.month,
        new_lunar_day: row.recomputed.day
      }))
    )

    if (result.updated > 0) {
      revalidatePath('/dashboard')
      revalidatePath('/dashboard/members')
      revalidatePath('/dashboard/events')
    }

    return {
      updated: result.updated,
      failed: result.failed,
      skipped: validIds.length - result.updated - result.failed
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}
