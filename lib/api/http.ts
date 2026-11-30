import type {
  AdminUserData,
  GalleryItem,
  Person,
  Profile,
  Relationship,
  RelationshipType,
  UserRole
} from '@/types'
import type {
  CustomEventExport,
  GalleryTagExport,
  PersonDetailsPrivateExport,
  PersonExport,
  RelationshipExport,
  RestoreCounts,
  RestorePayload
} from '@/utils/backupPayload'
import type { CustomEventRecord } from '@/utils/eventHelpers'
import type { GenerationUpdate } from '@/utils/generationUpdates'
import type { PrivateDetails } from '@/utils/privateDetails'

import { ApiError, type AuthUser } from './types'

export interface SessionData {
  user: AuthUser
  profile: Profile
}

export interface GalleryPageResponse {
  items: GalleryItem[]
  page: number
  pageCount: number
  total: number
}

export interface ExportDataResponse {
  persons: PersonExport[]
  relationships: RelationshipExport[]
  person_details_private: PersonDetailsPrivateExport[]
  custom_events: CustomEventExport[]
  gallery_item_persons: GalleryTagExport[]
}

export interface MergeSummaryResponse {
  relationships_moved: number
  relationships_dropped: number
  details_fields_filled: number
  person_fields_filled: number
}

export interface ApprovalStatusResponse {
  status:
    | 'pending'
    | 'approved'
    | 'processed'
    | 'revoked'
    | 'expired'
    | 'invalid'
    | 'not_found'
  email?: string | null
}

export interface HealthResponse {
  status: 'ok' | 'error'
  database: 'ok' | 'error' | 'unconfigured'
  schemaReady: boolean
}

export interface LunarRecomputePayloadRow {
  id: string
  death_year: number
  death_month: number
  death_day: number
  stored_lunar_year: number
  stored_lunar_month: number
  stored_lunar_day: number
  new_lunar_year: number
  new_lunar_month: number
  new_lunar_day: number
}

export interface LunarRecomputeResult {
  updated: number
  failed: number
  skipped: number
}

export interface RelationshipCreateInput {
  type: RelationshipType
  person_a: string
  person_b: string
  note?: string | null
}

export interface CustomEventWriteInput {
  name: string
  event_date: string
  location: string | null
  content: string | null
  recurrence?: string
}

export interface GalleryWriteInput {
  title: string
  description: string | null
  image_url: string
  event_date: string | null
  person_ids?: string[]
  has_person_ids?: boolean
}

export interface UploadResult {
  url: string
  path: string
  provider: string
}

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>

export interface GiaphaClientTransport {
  baseUrl: string
  token?: string | null
  fetchImpl?: FetchLike
}

/**
 * Typed HTTP client for the Unified Go API Gia Pha module.
 * Works identically on the server (pointing at `${GIAPHA_API_URL}/api/v1/giapha`
 * with Bearer JWT) and in the browser (pointing at same-origin `/api/giapha`).
 */
export class GiaphaApiClient {
  private readonly baseUrl: string
  private readonly token: string | null
  private readonly fetchImpl: FetchLike

  constructor(transport: GiaphaClientTransport) {
    this.baseUrl = transport.baseUrl.replace(/\/+$/, '')
    this.token = transport.token ?? null
    this.fetchImpl =
      transport.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers)
    if (this.token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${this.token}`)
    }
    if (
      init.body &&
      !(init.body instanceof FormData) &&
      !headers.has('Content-Type')
    ) {
      headers.set('Content-Type', 'application/json')
    }

    const timeoutMs =
      path.startsWith('/upload/') || path.startsWith('/data/')
        ? 120_000
        : 25_000

    const fetchFn = this.fetchImpl
    const response = await fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      cache: 'no-store',
      signal: init.signal ?? AbortSignal.timeout(timeoutMs)
    })

    const text = await response.text()
    let parsed: Record<string, unknown> = {}
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>
      } catch {
        if (!response.ok) {
          throw new ApiError(text || response.statusText, response.status)
        }
      }
    }

    if (!response.ok) {
      const msg =
        (typeof parsed.error === 'string' && parsed.error) ||
        (typeof parsed.message === 'string' && parsed.message) ||
        response.statusText ||
        `HTTP ${response.status}`
      const code = typeof parsed.code === 'string' ? parsed.code : undefined
      throw new ApiError(msg, response.status, code)
    }

    return parsed as T
  }

  // ── Health & Auth ──────────────────────────────────────────────────────

  async health(): Promise<HealthResponse> {
    return this.request<HealthResponse>('/health')
  }

  async getMe(): Promise<SessionData> {
    const res = await this.request<{ user: AuthUser; profile: Profile }>(
      '/auth/me'
    )
    return { user: res.user, profile: res.profile }
  }

  async notifyPending(): Promise<{ sent: boolean }> {
    return this.request<{ sent: boolean }>('/auth/notify-pending', {
      method: 'POST'
    })
  }

  // ── Approval Links ─────────────────────────────────────────────────────

  async getApproval(token: string): Promise<ApprovalStatusResponse> {
    return this.request<ApprovalStatusResponse>(
      `/approval/${encodeURIComponent(token)}`
    )
  }

  async postApproval(token: string): Promise<ApprovalStatusResponse> {
    return this.request<ApprovalStatusResponse>(
      `/approval/${encodeURIComponent(token)}`,
      { method: 'POST' }
    )
  }

  // ── Admin User Management ──────────────────────────────────────────────

  async listAdminUsers(): Promise<AdminUserData[]> {
    const res = await this.request<{ data: AdminUserData[] }>('/admin/users')
    return res.data ?? []
  }

  async createAdminUser(input: {
    email: string
    password: string
    role: UserRole
    is_active: boolean
  }): Promise<{ id: string }> {
    return this.request<{ id: string }>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(input)
    })
  }

  async setUserRole(userId: string, role: UserRole): Promise<void> {
    await this.request(`/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role })
    })
  }

  async setUserStatus(userId: string, isActive: boolean): Promise<void> {
    await this.request(`/admin/users/${encodeURIComponent(userId)}/status`, {
      method: 'PUT',
      body: JSON.stringify({ is_active: isActive })
    })
  }

  async deleteUser(userId: string): Promise<void> {
    await this.request(`/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE'
    })
  }

  // ── Persons & Private Details ──────────────────────────────────────────

  async listPersons(params?: {
    ids?: string[]
    order?: 'birth_year' | 'full_name' | 'created_at' | 'id'
    eventsOnly?: boolean
    lunarOnly?: boolean
  }): Promise<Person[]> {
    // Chunk large UUID lists to stay safely below Nginx (8 KiB) & Go (32 KiB) header limits.
    const IDS_CHUNK_SIZE = 150
    if (params?.ids && params.ids.length > IDS_CHUNK_SIZE) {
      const uniqueIds = [...new Set(params.ids)]
      const chunks: string[][] = []
      for (let i = 0; i < uniqueIds.length; i += IDS_CHUNK_SIZE) {
        chunks.push(uniqueIds.slice(i, i + IDS_CHUNK_SIZE))
      }
      const pages = await Promise.all(
        chunks.map((ids) => this.listPersons({ ...params, ids }))
      )
      return pages.flat()
    }

    const qs = new URLSearchParams()
    if (params?.ids && params.ids.length > 0) {
      qs.set('ids', params.ids.join(','))
    }
    if (params?.order) qs.set('order', params.order)
    if (params?.eventsOnly) qs.set('events_only', 'true')
    if (params?.lunarOnly) qs.set('lunar_only', 'true')
    const query = qs.toString()
    const res = await this.request<{ data: Person[] }>(
      `/persons${query ? `?${query}` : ''}`
    )
    return res.data ?? []
  }

  async getPerson(
    id: string,
    includePrivate = false
  ): Promise<{ person: Person; privateDetails: PrivateDetails | null }> {
    const qs = includePrivate ? '?include_private=true' : ''
    const res = await this.request<{
      data: Person
      private_details?: PrivateDetails | null
    }>(`/persons/${encodeURIComponent(id)}${qs}`)
    return {
      person: res.data,
      privateDetails: res.private_details ?? null
    }
  }

  async createPerson(data: Record<string, unknown>): Promise<Person> {
    const res = await this.request<{ data: Person }>('/persons', {
      method: 'POST',
      body: JSON.stringify(data)
    })
    return res.data
  }

  async updatePerson(
    id: string,
    data: Record<string, unknown>
  ): Promise<Person> {
    const res = await this.request<{ data: Person }>(
      `/persons/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(data)
      }
    )
    return res.data
  }

  async deletePerson(id: string): Promise<void> {
    await this.request(`/persons/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    })
  }

  async getPrivateDetails(personId: string): Promise<PrivateDetails | null> {
    const res = await this.request<{ data: PrivateDetails | null }>(
      `/persons/${encodeURIComponent(personId)}/private`
    )
    return res.data ?? null
  }

  async upsertPrivateDetails(
    personId: string,
    data: PrivateDetails
  ): Promise<void> {
    await this.request(`/persons/${encodeURIComponent(personId)}/private`, {
      method: 'PUT',
      body: JSON.stringify(data)
    })
  }

  async deletePrivateDetails(personId: string): Promise<void> {
    await this.request(`/persons/${encodeURIComponent(personId)}/private`, {
      method: 'DELETE'
    })
  }

  async updateGenerations(updates: GenerationUpdate[]): Promise<number> {
    const res = await this.request<{ updated: number }>(
      '/persons/generations',
      {
        method: 'POST',
        body: JSON.stringify({ updates })
      }
    )
    return res.updated ?? updates.length
  }

  async lunarRecompute(
    rows: LunarRecomputePayloadRow[]
  ): Promise<LunarRecomputeResult> {
    return this.request<LunarRecomputeResult>('/persons/lunar-recompute', {
      method: 'POST',
      body: JSON.stringify({ rows })
    })
  }

  async mergePersons(
    keepId: string,
    dropId: string
  ): Promise<MergeSummaryResponse> {
    const res = await this.request<{ data: MergeSummaryResponse }>(
      '/persons/merge',
      {
        method: 'POST',
        body: JSON.stringify({ keep_id: keepId, drop_id: dropId })
      }
    )
    return res.data
  }

  // ── Relationships ──────────────────────────────────────────────────────

  async listRelationships(params?: {
    personId?: string
    personIds?: string[]
    types?: RelationshipType[]
  }): Promise<Relationship[]> {
    const IDS_CHUNK_SIZE = 150
    if (params?.personIds && params.personIds.length > IDS_CHUNK_SIZE) {
      const uniqueIds = [...new Set(params.personIds)]
      const chunks: string[][] = []
      for (let i = 0; i < uniqueIds.length; i += IDS_CHUNK_SIZE) {
        chunks.push(uniqueIds.slice(i, i + IDS_CHUNK_SIZE))
      }
      const pages = await Promise.all(
        chunks.map((personIds) =>
          this.listRelationships({ ...params, personIds })
        )
      )
      const deduped = new Map<string, Relationship>()
      for (const rel of pages.flat()) {
        deduped.set(rel.id, rel)
      }
      return [...deduped.values()]
    }

    const qs = new URLSearchParams()
    if (params?.personId) qs.set('person_id', params.personId)
    if (params?.personIds && params.personIds.length > 0) {
      qs.set('person_ids', params.personIds.join(','))
    }
    if (params?.types && params.types.length > 0) {
      qs.set('types', params.types.join(','))
    }
    const query = qs.toString()
    const res = await this.request<{ data: Relationship[] }>(
      `/relationships${query ? `?${query}` : ''}`
    )
    return res.data ?? []
  }

  async createRelationship(
    input: RelationshipCreateInput
  ): Promise<Relationship> {
    const res = await this.request<{ data: Relationship }>('/relationships', {
      method: 'POST',
      body: JSON.stringify(input)
    })
    return res.data
  }

  async createRelationships(
    items: RelationshipCreateInput[]
  ): Promise<Relationship[]> {
    const res = await this.request<{ items: Relationship[] }>(
      '/relationships',
      {
        method: 'POST',
        body: JSON.stringify({ items })
      }
    )
    return res.items ?? []
  }

  async deleteRelationship(id: string): Promise<void> {
    await this.request(`/relationships/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    })
  }

  // ── Custom Events ──────────────────────────────────────────────────────

  async listEvents(): Promise<CustomEventRecord[]> {
    const res = await this.request<{ data: CustomEventRecord[] }>('/events')
    return res.data ?? []
  }

  async createEvent(input: CustomEventWriteInput): Promise<CustomEventRecord> {
    const res = await this.request<{ data: CustomEventRecord }>('/events', {
      method: 'POST',
      body: JSON.stringify(input)
    })
    return res.data
  }

  async updateEvent(id: string, input: CustomEventWriteInput): Promise<void> {
    await this.request(`/events/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(input)
    })
  }

  async deleteEvent(id: string): Promise<void> {
    await this.request(`/events/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    })
  }

  // ── Family Settings ────────────────────────────────────────────────────

  async getSettings(): Promise<{ default_root_id: string | null }> {
    const res = await this.request<{
      data?: { default_root_id?: string | null }
    }>('/settings')
    return { default_root_id: res.data?.default_root_id ?? null }
  }

  async updateSettings(defaultRootId: string | null): Promise<void> {
    await this.request('/settings', {
      method: 'PUT',
      body: JSON.stringify({ default_root_id: defaultRootId })
    })
  }

  // ── Gallery & Uploads ──────────────────────────────────────────────────

  async listGallery(params?: {
    page?: number
    limit?: number
    personId?: string | null
  }): Promise<GalleryPageResponse> {
    const qs = new URLSearchParams()
    if (params?.page) qs.set('page', String(params.page))
    if (params?.limit) qs.set('limit', String(params.limit))
    if (params?.personId) qs.set('person_id', params.personId)
    const query = qs.toString()
    const res = await this.request<{ data: GalleryPageResponse }>(
      `/gallery${query ? `?${query}` : ''}`
    )
    return res.data
  }

  async createGalleryItem(input: GalleryWriteInput): Promise<GalleryItem> {
    const res = await this.request<{ data: GalleryItem }>('/gallery', {
      method: 'POST',
      body: JSON.stringify(input)
    })
    return res.data
  }

  async updateGalleryItem(id: string, input: GalleryWriteInput): Promise<void> {
    await this.request(`/gallery/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(input)
    })
  }

  async deleteGalleryItem(id: string): Promise<void> {
    await this.request(`/gallery/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    })
  }

  async uploadAvatar(
    file: File | Blob,
    filename?: string
  ): Promise<UploadResult> {
    const form = new FormData()
    form.append(
      'file',
      file,
      filename ?? (file instanceof File ? file.name : 'avatar.jpg')
    )
    return this.request<UploadResult>('/upload/avatar', {
      method: 'POST',
      body: form
    })
  }

  async uploadGalleryImage(
    file: File | Blob,
    filename?: string
  ): Promise<UploadResult> {
    const form = new FormData()
    form.append(
      'file',
      file,
      filename ?? (file instanceof File ? file.name : 'photo.jpg')
    )
    return this.request<UploadResult>('/upload/gallery', {
      method: 'POST',
      body: form
    })
  }

  // ── Backup / Restore / Append Import ───────────────────────────────────

  async exportData(): Promise<ExportDataResponse> {
    const res = await this.request<{ data: ExportDataResponse }>('/data/export')
    return res.data
  }

  async restoreBackup(payload: RestorePayload): Promise<RestoreCounts> {
    const res = await this.request<{ data: RestoreCounts }>('/data/restore', {
      method: 'POST',
      body: JSON.stringify(payload)
    })
    return res.data
  }

  async appendImport(payload: RestorePayload): Promise<RestoreCounts> {
    const res = await this.request<{ data: RestoreCounts }>('/data/append', {
      method: 'POST',
      body: JSON.stringify(payload)
    })
    return res.data
  }
}
