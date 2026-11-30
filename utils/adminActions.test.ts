import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { getMessages } from '@/lib/i18n/messages'
import { mockApiServer } from '@/utils/testing/mockApiServer'

const vi = getMessages('vi')

const { appendImportData, exportData, importData } =
  await import('@/app/actions/data')
const { checkTreeData } = await import('@/app/actions/dataCheck')
const { scanPossibleDuplicates } = await import('@/app/actions/duplicateScan')
const { applyLunarRecompute, previewLunarRecompute } =
  await import('@/app/actions/lunarRecompute')
const { loadMergePreview, mergePersons } =
  await import('@/app/actions/mergePersons')
const { getMigrationStatus, installDatabase, runPendingMigrations } =
  await import('@/app/actions/migrations')

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

function backup() {
  return {
    version: 3,
    persons: [
      {
        id: A,
        full_name: 'Nguyễn Văn An',
        gender: 'male',
        is_deceased: false,
        is_in_law: false
      }
    ],
    relationships: [],
    person_details_private: [],
    custom_events: []
  } as unknown as Parameters<typeof importData>[0]
}

const originalApiUrl = process.env.GIAPHA_API_URL

beforeEach(() => {
  mockApiServer.reset()
  process.env.GIAPHA_API_URL = 'https://api.giapha.test'
})

afterEach(() => {
  if (originalApiUrl === undefined) delete process.env.GIAPHA_API_URL
  else process.env.GIAPHA_API_URL = originalApiUrl
})

describe('admin-only actions refuse non-admins before calling the API', () => {
  const adminActions: Record<string, () => Promise<unknown>> = {
    exportData: () => exportData(),
    importData: () => importData(backup()),
    appendImportData: () => appendImportData(backup()),
    checkTreeData: () => checkTreeData(),
    scanPossibleDuplicates: () => scanPossibleDuplicates(),
    previewLunarRecompute: () => previewLunarRecompute(),
    applyLunarRecompute: () => applyLunarRecompute([A]),
    loadMergePreview: () => loadMergePreview(A, B),
    mergePersons: () => mergePersons(A, B),
    getMigrationStatus: () => getMigrationStatus(),
    runPendingMigrations: () => runPendingMigrations()
  }

  test.each(Object.entries(adminActions))(
    '%s rejects a non-admin with zero API calls',
    async (_name, run) => {
      const result = (await run()) as { error?: string; success?: boolean }
      expect(result.error).toBeDefined()
      expect(mockApiServer.calls).toHaveLength(0)
      expect(mockApiServer.revalidatePath).not.toHaveBeenCalled()
    }
  )
})

describe('exportData / importData / appendImportData', () => {
  beforeEach(() => {
    mockApiServer.isAdmin = true
  })

  test('exportData fetches /data/export and filters by branch when requested', async () => {
    mockApiServer.handler = () => ({
      status: 200,
      body: {
        data: {
          persons: [
            {
              id: A,
              full_name: 'An',
              gender: 'male',
              is_deceased: false,
              is_in_law: false
            },
            {
              id: B,
              full_name: 'Bình',
              gender: 'male',
              is_deceased: false,
              is_in_law: false
            }
          ],
          relationships: [],
          person_details_private: [],
          custom_events: [],
          gallery_item_persons: [
            { gallery_item_id: 'g1', person_id: A },
            { gallery_item_id: 'g2', person_id: B }
          ]
        }
      }
    })

    const res = await exportData(A)
    expect('error' in res).toBe(false)
    if (!('error' in res)) {
      expect(res.persons.map((p) => p.id)).toEqual([A])
      expect(res.gallery_item_persons).toEqual([
        { gallery_item_id: 'g1', person_id: A }
      ])
    }
  })

  test('importData validates payload and posts to /data/restore', async () => {
    mockApiServer.handler = () => ({
      status: 200,
      body: {
        data: {
          persons: 1,
          relationships: 0,
          privateDetails: 0,
          customEvents: 0
        }
      }
    })
    const res = await importData(backup())
    expect(res).toMatchObject({ success: true })
    expect(mockApiServer.calls[0]).toMatchObject({
      method: 'POST',
      path: '/data/restore'
    })
    expect(mockApiServer.revalidatePath).toHaveBeenCalledWith('/dashboard')
  })

  test('appendImportData remaps IDs and posts to /data/append', async () => {
    mockApiServer.handler = () => ({
      status: 200,
      body: {
        data: {
          persons: 1,
          relationships: 0,
          privateDetails: 0,
          customEvents: 0
        }
      }
    })
    const res = await appendImportData(backup())
    expect(res).toMatchObject({ success: true })
    expect(mockApiServer.calls[0]).toMatchObject({
      method: 'POST',
      path: '/data/append'
    })
    const body = mockApiServer.calls[0].body as {
      persons: Array<{ id: string }>
    }
    expect(body.persons[0].id).not.toBe(A)
  })
})

describe('checkTreeData & scanPossibleDuplicates', () => {
  beforeEach(() => {
    mockApiServer.isAdmin = true
  })

  test('checkTreeData loads persons and relationships from the API', async () => {
    mockApiServer.handler = (req) => {
      if (req.path === '/persons') {
        return {
          status: 200,
          body: {
            data: [
              {
                id: A,
                full_name: 'An',
                gender: 'male',
                birth_year: 2000,
                death_year: 1990
              }
            ]
          }
        }
      }
      return { status: 200, body: { data: [] } }
    }
    const res = await checkTreeData()
    expect('error' in res).toBe(false)
    if (!('error' in res)) {
      expect(res.findings.length).toBeGreaterThan(0)
    }
  })

  test('scanPossibleDuplicates groups matching names with same birth year', async () => {
    mockApiServer.handler = (req) => {
      if (req.path === '/persons') {
        return {
          status: 200,
          body: {
            data: [
              {
                id: A,
                full_name: 'Nguyễn Văn An',
                birth_year: 1950,
                death_year: null
              },
              {
                id: B,
                full_name: 'Nguyen Van An',
                birth_year: 1950,
                death_year: null
              }
            ]
          }
        }
      }
      return { status: 200, body: { data: [] } }
    }
    const res = await scanPossibleDuplicates()
    expect('error' in res).toBe(false)
    if (!('error' in res)) {
      expect(res.groups).toHaveLength(1)
    }
  })
})

describe('lunarRecompute actions', () => {
  beforeEach(() => {
    mockApiServer.isAdmin = true
  })

  test('previewLunarRecompute queries /persons?lunar_only=true', async () => {
    mockApiServer.handler = () => ({ status: 200, body: { data: [] } })
    const res = await previewLunarRecompute()
    expect(res).toEqual({ rows: [] })
    expect(mockApiServer.calls[0].query.get('lunar_only')).toBe('true')
  })

  test('applyLunarRecompute rejects invalid UUID selection', async () => {
    const res = await applyLunarRecompute(['not-a-uuid'])
    expect(res).toEqual({ error: vi.lunarRecomputeInvalidSelection })
    expect(mockApiServer.calls).toHaveLength(0)
  })
})

describe('mergePersons actions', () => {
  beforeEach(() => {
    mockApiServer.isAdmin = true
  })

  test('loadMergePreview refuses identical or invalid ids', async () => {
    expect(await loadMergePreview(A, A)).toEqual({ error: vi.mergeSameMember })
    expect(await loadMergePreview('bad', B)).toEqual({
      error: vi.mergeInvalidMember
    })
    expect(mockApiServer.calls).toHaveLength(0)
  })

  test('mergePersons posts to /persons/merge and revalidates paths', async () => {
    mockApiServer.handler = () => ({
      status: 200,
      body: {
        data: {
          relationships_moved: 2,
          relationships_dropped: 1,
          details_fields_filled: 1,
          person_fields_filled: 0
        }
      }
    })
    const res = await mergePersons(A, B)
    expect(res).toEqual({
      summary: {
        relationships_moved: 2,
        relationships_dropped: 1,
        details_fields_filled: 1,
        person_fields_filled: 0
      }
    })
    expect(mockApiServer.calls[0]).toMatchObject({
      method: 'POST',
      path: '/persons/merge',
      body: { keep_id: A, drop_id: B }
    })
    expect(mockApiServer.revalidatePath).toHaveBeenCalledWith('/dashboard/data')
  })
})

describe('migrations & setup actions', () => {
  beforeEach(() => {
    mockApiServer.isAdmin = true
  })

  test('getMigrationStatus reports ready when Go API health is ok', async () => {
    mockApiServer.handler = () => ({
      status: 200,
      body: { status: 'ok', database: 'ok', schemaReady: true }
    })
    const status = await getMigrationStatus()
    expect(status.configured).toBe(true)
    expect(status.databaseReachable).toBe(true)
    expect(status.migrations).toHaveLength(1)
    expect(status.migrations[0].appliedAt).not.toBeNull()
  })

  test('getMigrationStatus reports unconfigured when GIAPHA_API_URL is missing', async () => {
    delete process.env.GIAPHA_API_URL
    const status = await getMigrationStatus()
    expect(status.configured).toBe(false)
    expect(status.error).toBe(vi.databaseConfigMissing)
  })

  test('runPendingMigrations and installDatabase check Go API /health', async () => {
    mockApiServer.handler = () => ({
      status: 200,
      body: { status: 'ok', database: 'ok', schemaReady: true }
    })
    expect(await runPendingMigrations()).toMatchObject({
      success: true,
      message: vi.databaseAlreadyCurrent
    })
    expect(await installDatabase()).toEqual({ success: true })
  })
})
