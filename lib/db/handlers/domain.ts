import type { RowDataPacket } from 'mysql2/promise'

import type { GalleryItem, Relationship, RelationshipType } from '@/types'
import type {
  GalleryTagExport,
  RestoreCounts,
  RestorePayload
} from '@/utils/backupPayload'

import {
  boolToInt,
  dedupeValidUUIDs,
  detectImageType,
  errorCodeResponse,
  errorResponse,
  formatDateOnly,
  formatTime,
  isDuplicateKeyError,
  isValidUUID,
  jsonResponse,
  newUUID,
  nowUTC,
  parseDateOnly,
  parseISOOrTimestamp,
  toNullableString,
  trimToNull
} from '../helpers'
import {
  ensureReady,
  execStatement,
  isDirectSqlConfigured,
  queryRows,
  withTransaction,
  type SqlParam
} from '../pool'
import { uploadImageBytes } from '../upload'
import type { AuthenticatedAccount } from './auth'
import {
  mapPersonRow,
  PERSON_SELECT_COLUMNS,
  validateGender
} from './persons'

const DEFAULT_GALLERY_PAGE_SIZE = 24
const MAX_GALLERY_PAGE_SIZE = 100
const MAX_AVATAR_BYTES = 2 * 1024 * 1024
const MAX_GALLERY_BYTES = 10 * 1024 * 1024

const MAX_RESTORE_PERSONS = 10_000
const MAX_RESTORE_RELATIONSHIPS = 30_000
const MAX_RESTORE_PRIVATE = 10_000
const MAX_RESTORE_EVENTS = 10_000
const MAX_RESTORE_TAGS = 100_000

function validateRelationshipType(t: unknown): t is RelationshipType {
  return (
    t === 'marriage' || t === 'biological_child' || t === 'adopted_child'
  )
}

function validateRecurrence(
  r: unknown
): 'none' | 'yearly_solar' | 'yearly_lunar' {
  if (r === 'yearly_solar' || r === 'yearly_lunar') return r
  return 'none'
}

export function mapRelationshipRow(row: RowDataPacket): Relationship {
  return {
    id: String(row.id),
    type: String(row.type) as RelationshipType,
    person_a: String(row.person_a),
    person_b: String(row.person_b),
    note: toNullableString(row.note),
    created_at: formatTime(row.created_at),
    updated_at: formatTime(row.updated_at)
  }
}

// ── Relationships ──────────────────────────────────────────────────────────

export async function handleListRelationships(
  request: Request
): Promise<Response> {
  const q = new URL(request.url).searchParams
  const where: string[] = []
  const args: SqlParam[] = []

  const pid = q.get('person_id')?.trim()
  if (pid) {
    if (!isValidUUID(pid)) {
      return errorResponse(400, 'person_id không hợp lệ')
    }
    where.push('(person_a = ? OR person_b = ?)')
    args.push(pid, pid)
  }

  const rawIds = q.get('person_ids')?.trim()
  if (rawIds) {
    const validIds = rawIds
      .split(',')
      .map((s) => s.trim())
      .filter((s) => isValidUUID(s))
    if (validIds.length === 0) {
      return jsonResponse({ success: true, data: [] })
    }
    const ph = validIds.map(() => '?').join(',')
    where.push(`(person_a IN (${ph}) OR person_b IN (${ph}))`)
    args.push(...validIds, ...validIds)
  }

  const rawTypes = q.get('types')?.trim()
  if (rawTypes) {
    const validTypes = rawTypes
      .split(',')
      .map((s) => s.trim())
      .filter((s) => validateRelationshipType(s))
    if (validTypes.length > 0) {
      where.push(`type IN (${validTypes.map(() => '?').join(',')})`)
      args.push(...validTypes)
    }
  }

  const sql = `SELECT id, type, person_a, person_b, note, created_at, updated_at FROM relationships${
    where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
  } ORDER BY created_at ASC, id ASC`

  try {
    const rows = await queryRows<RowDataPacket>(sql, args)
    return jsonResponse({ success: true, data: rows.map(mapRelationshipRow) })
  } catch (err) {
    console.error('[GiaPha] handleListRelationships error:', err)
    return errorResponse(500, 'Không thể tải danh sách mối quan hệ')
  }
}

export async function handleCreateRelationship(
  request: Request
): Promise<Response> {
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return errorResponse(400, 'Dữ liệu mối quan hệ không hợp lệ')
  }

  interface RelInput {
    type?: unknown
    person_a?: unknown
    person_b?: unknown
    note?: unknown
  }

  const items: RelInput[] =
    raw &&
    typeof raw === 'object' &&
    Array.isArray((raw as { items?: unknown }).items) &&
    (raw as { items: RelInput[] }).items.length > 0
      ? (raw as { items: RelInput[] }).items
      : raw && typeof raw === 'object'
        ? [raw as RelInput]
        : []

  if (items.length === 0) {
    return errorResponse(400, 'Dữ liệu mối quan hệ không hợp lệ')
  }

  for (const item of items) {
    if (!validateRelationshipType(item.type)) {
      return errorResponse(400, 'Loại mối quan hệ không hợp lệ')
    }
    if (!isValidUUID(item.person_a) || !isValidUUID(item.person_b)) {
      return errorResponse(400, 'ID thành viên không hợp lệ')
    }
    if (item.person_a.trim() === item.person_b.trim()) {
      return errorResponse(400, 'Không thể tạo mối quan hệ với chính mình')
    }
  }

  try {
    const created = await withTransaction<Relationship[]>(async (conn) => {
      const now = nowUTC()
      const out: Relationship[] = []
      for (const item of items) {
        const id = newUUID()
        const type = item.type as RelationshipType
        const personA = (item.person_a as string).trim()
        const personB = (item.person_b as string).trim()
        const note = trimToNull(item.note)

        await conn.execute(
          `INSERT INTO relationships (id, type, person_a, person_b, note, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [id, type, personA, personB, note, now, now]
        )
        out.push({
          id,
          type,
          person_a: personA,
          person_b: personB,
          note,
          created_at: formatTime(now),
          updated_at: formatTime(now)
        })
      }
      return out
    })

    if (created.length === 1) {
      return jsonResponse(
        { success: true, data: created[0], items: created },
        201
      )
    }
    return jsonResponse({ success: true, data: created, items: created }, 201)
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      return errorCodeResponse(409, '23505', 'Mối quan hệ này đã tồn tại')
    }
    console.error('[GiaPha] handleCreateRelationship error:', err)
    return errorResponse(500, 'Không thể thêm mối quan hệ')
  }
}

export async function handleDeleteRelationship(
  relId: string
): Promise<Response> {
  const id = relId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID mối quan hệ không hợp lệ')
  }

  try {
    const res = await execStatement(`DELETE FROM relationships WHERE id = ?`, [
      id
    ])
    if (res.affectedRows === 0) {
      return errorCodeResponse(
        404,
        'RELATIONSHIP_NOT_DELETED',
        'Không tìm thấy mối quan hệ'
      )
    }
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleDeleteRelationship error:', err)
    return errorResponse(500, 'Không thể xóa mối quan hệ')
  }
}

// ── Custom Events ──────────────────────────────────────────────────────────

export async function handleListEvents(): Promise<Response> {
  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT id, name, content, event_date, location, recurrence, created_by, created_at, updated_at
       FROM custom_events ORDER BY event_date ASC, id ASC`
    )
    const data = rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      content: toNullableString(r.content),
      event_date: formatDateOnly(r.event_date) ?? '1970-01-01',
      location: toNullableString(r.location),
      recurrence: String(r.recurrence),
      created_by: toNullableString(r.created_by),
      created_at: formatTime(r.created_at),
      updated_at: formatTime(r.updated_at)
    }))
    return jsonResponse({ success: true, data })
  } catch (err) {
    console.error('[GiaPha] handleListEvents error:', err)
    return errorResponse(500, 'Không thể tải danh sách sự kiện')
  }
}

export async function handleCreateEvent(
  request: Request,
  acc: AuthenticatedAccount
): Promise<Response> {
  let req: Record<string, unknown>
  try {
    req = (await request.json()) as Record<string, unknown>
  } catch {
    return errorResponse(400, 'Dữ liệu sự kiện không hợp lệ')
  }

  const name = typeof req.name === 'string' ? req.name.trim() : ''
  if (!name || name.length > 255) {
    return errorResponse(400, 'Tên sự kiện không hợp lệ')
  }
  const eventDate = parseDateOnly(req.event_date)
  if (!eventDate) {
    return errorResponse(400, 'Ngày sự kiện không hợp lệ (YYYY-MM-DD)')
  }
  const recurrence = validateRecurrence(req.recurrence)
  const content = trimToNull(req.content)
  const location = trimToNull(req.location)
  const id = newUUID()
  const now = nowUTC()

  try {
    await execStatement(
      `INSERT INTO custom_events (id, name, content, event_date, location, recurrence, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        name,
        content,
        eventDate,
        location,
        recurrence,
        acc.user.id,
        now,
        now
      ]
    )
    return jsonResponse(
      {
        success: true,
        data: {
          id,
          name,
          content,
          event_date: eventDate,
          location,
          recurrence,
          created_by: acc.user.id,
          created_at: formatTime(now),
          updated_at: formatTime(now)
        }
      },
      201
    )
  } catch (err) {
    console.error('[GiaPha] handleCreateEvent error:', err)
    return errorResponse(500, 'Không thể tạo sự kiện')
  }
}

export async function handleUpdateEvent(
  request: Request,
  acc: AuthenticatedAccount,
  eventId: string
): Promise<Response> {
  const id = eventId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID sự kiện không hợp lệ')
  }

  let req: Record<string, unknown>
  try {
    req = (await request.json()) as Record<string, unknown>
  } catch {
    return errorResponse(400, 'Dữ liệu sự kiện không hợp lệ')
  }

  const name = typeof req.name === 'string' ? req.name.trim() : ''
  if (!name || name.length > 255) {
    return errorResponse(400, 'Tên sự kiện không hợp lệ')
  }
  const eventDate = parseDateOnly(req.event_date)
  if (!eventDate) {
    return errorResponse(400, 'Ngày sự kiện không hợp lệ (YYYY-MM-DD)')
  }
  const recurrence = validateRecurrence(req.recurrence)

  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT created_by FROM custom_events WHERE id = ?`,
      [id]
    )
    if (!rows[0]) {
      return errorCodeResponse(
        404,
        'EVENT_NOT_ALLOWED',
        'Không tìm thấy sự kiện'
      )
    }

    const owner = toNullableString(rows[0].created_by)
    const isAdmin = acc.profile.role === 'admin' && acc.profile.is_active
    if (!isAdmin && owner !== acc.user.id) {
      return errorCodeResponse(
        403,
        'EVENT_NOT_ALLOWED',
        'Bạn không có quyền sửa sự kiện này'
      )
    }

    await execStatement(
      `UPDATE custom_events
       SET name = ?, content = ?, event_date = ?, location = ?, recurrence = ?, updated_at = ?
       WHERE id = ?`,
      [
        name,
        trimToNull(req.content),
        eventDate,
        trimToNull(req.location),
        recurrence,
        nowUTC(),
        id
      ]
    )
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleUpdateEvent error:', err)
    return errorResponse(500, 'Không thể cập nhật sự kiện')
  }
}

export async function handleDeleteEvent(
  acc: AuthenticatedAccount,
  eventId: string
): Promise<Response> {
  const id = eventId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID sự kiện không hợp lệ')
  }

  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT created_by FROM custom_events WHERE id = ?`,
      [id]
    )
    if (!rows[0]) {
      return errorCodeResponse(
        404,
        'EVENT_NOT_ALLOWED',
        'Không tìm thấy sự kiện'
      )
    }

    const owner = toNullableString(rows[0].created_by)
    const isAdmin = acc.profile.role === 'admin' && acc.profile.is_active
    if (!isAdmin && owner !== acc.user.id) {
      return errorCodeResponse(
        403,
        'EVENT_NOT_ALLOWED',
        'Bạn không có quyền xóa sự kiện này'
      )
    }

    await execStatement(`DELETE FROM custom_events WHERE id = ?`, [id])
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleDeleteEvent error:', err)
    return errorResponse(500, 'Không thể xóa sự kiện')
  }
}

// ── Family Settings ────────────────────────────────────────────────────────

export async function handleGetSettings(): Promise<Response> {
  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT id, default_root_id, updated_at FROM family_settings LIMIT 1`
    )
    if (!rows[0]) {
      return jsonResponse({
        success: true,
        data: { default_root_id: null }
      })
    }
    return jsonResponse({
      success: true,
      data: {
        id: String(rows[0].id),
        default_root_id: toNullableString(rows[0].default_root_id),
        updated_at: formatTime(rows[0].updated_at)
      }
    })
  } catch (err) {
    console.error('[GiaPha] handleGetSettings error:', err)
    return errorResponse(500, 'Không thể tải cài đặt dòng họ')
  }
}

export async function handleUpdateSettings(
  request: Request
): Promise<Response> {
  let req: { default_root_id?: unknown }
  try {
    req = (await request.json()) as { default_root_id?: unknown }
  } catch {
    return errorResponse(400, 'Dữ liệu cài đặt không hợp lệ')
  }

  let rootVal: string | null = null
  if (
    typeof req.default_root_id === 'string' &&
    req.default_root_id.trim() !== ''
  ) {
    const rid = req.default_root_id.trim()
    if (!isValidUUID(rid)) {
      return errorResponse(400, 'ID thành viên không hợp lệ')
    }
    rootVal = rid
  }

  try {
    const now = nowUTC()
    const rows = await queryRows<RowDataPacket>(
      `SELECT id FROM family_settings LIMIT 1`
    )
    if (!rows[0]) {
      await execStatement(
        `INSERT INTO family_settings (id, default_root_id, updated_at) VALUES (?, ?, ?)`,
        [newUUID(), rootVal, now]
      )
    } else {
      await execStatement(
        `UPDATE family_settings SET default_root_id = ?, updated_at = ? WHERE id = ?`,
        [rootVal, now, String(rows[0].id)]
      )
    }
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleUpdateSettings error:', err)
    return errorResponse(500, 'Không thể cập nhật cài đặt dòng họ')
  }
}

// ── Gallery & Uploads ──────────────────────────────────────────────────────

export async function handleListGallery(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams
  const rawPage = Number.parseInt(q.get('page') || '1', 10)
  let page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1

  const rawLimit = Number.parseInt(
    q.get('limit') || String(DEFAULT_GALLERY_PAGE_SIZE),
    10
  )
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, MAX_GALLERY_PAGE_SIZE)
      : DEFAULT_GALLERY_PAGE_SIZE

  const rawPersonId = q.get('person_id')?.trim() || ''
  const personId = isValidUUID(rawPersonId) ? rawPersonId : ''

  try {
    const countRows = personId
      ? await queryRows<RowDataPacket>(
          `SELECT COUNT(*) AS c FROM gallery_items g
           INNER JOIN gallery_item_persons t ON t.gallery_item_id = g.id
           WHERE t.person_id = ?`,
          [personId]
        )
      : await queryRows<RowDataPacket>(
          `SELECT COUNT(*) AS c FROM gallery_items`
        )

    const total = Number(countRows[0]?.c ?? 0)
    const pageCount = Math.max(1, Math.ceil(total / limit))
    if (page > pageCount) page = pageCount
    const offset = (page - 1) * limit

    // Note: pass integer literals for LIMIT/OFFSET to avoid MySQL/TiDB prepared-statement quirks.
    const safeLimit = Math.trunc(limit)
    const safeOffset = Math.trunc(offset)

    const rows = personId
      ? await queryRows<RowDataPacket>(
          `SELECT g.id, g.title, g.description, g.image_url, g.event_date, g.created_at, g.created_by
           FROM gallery_items g
           INNER JOIN gallery_item_persons t ON t.gallery_item_id = g.id
           WHERE t.person_id = ?
           ORDER BY (g.event_date IS NULL) ASC, g.event_date DESC, g.created_at DESC, g.id ASC
           LIMIT ${safeLimit} OFFSET ${safeOffset}`,
          [personId]
        )
      : await queryRows<RowDataPacket>(
          `SELECT id, title, description, image_url, event_date, created_at, created_by
           FROM gallery_items
           ORDER BY (event_date IS NULL) ASC, event_date DESC, created_at DESC, id ASC
           LIMIT ${safeLimit} OFFSET ${safeOffset}`
        )

    const items: GalleryItem[] = rows.map((r) => {
      const imageUrl = String(r.image_url)
      return {
        id: String(r.id),
        title: String(r.title),
        description: toNullableString(r.description),
        image_url: imageUrl,
        event_date: formatDateOnly(r.event_date),
        created_at: formatTime(r.created_at),
        created_by: toNullableString(r.created_by),
        storage_path: imageUrl,
        person_ids: []
      }
    })

    if (items.length > 0) {
      const ids = items.map((i) => i.id)
      const tagRows = await queryRows<RowDataPacket>(
        `SELECT gallery_item_id, person_id FROM gallery_item_persons
         WHERE gallery_item_id IN (${ids.map(() => '?').join(',')})
         ORDER BY gallery_item_id ASC, person_id ASC`,
        ids
      )
      const byItem = new Map<string, string[]>()
      for (const tr of tagRows) {
        const gid = String(tr.gallery_item_id)
        const pid = String(tr.person_id)
        const arr = byItem.get(gid) ?? []
        arr.push(pid)
        byItem.set(gid, arr)
      }
      for (const item of items) {
        item.person_ids = byItem.get(item.id) ?? []
      }
    }

    return jsonResponse({
      success: true,
      data: {
        items,
        page,
        pageCount,
        total
      }
    })
  } catch (err) {
    console.error('[GiaPha] handleListGallery error:', err)
    return errorResponse(500, 'Không thể tải danh sách ảnh')
  }
}

export async function handleCreateGallery(
  request: Request,
  acc: AuthenticatedAccount
): Promise<Response> {
  let req: Record<string, unknown>
  try {
    req = (await request.json()) as Record<string, unknown>
  } catch {
    return errorResponse(400, 'Dữ liệu ảnh không hợp lệ')
  }

  const title = typeof req.title === 'string' ? req.title.trim() : ''
  const imageUrl = typeof req.image_url === 'string' ? req.image_url.trim() : ''
  if (!title || title.length > 255) {
    return errorResponse(400, 'Tiêu đề ảnh không hợp lệ')
  }
  if (!imageUrl || imageUrl.length > 1024) {
    return errorResponse(400, 'Đường dẫn ảnh không hợp lệ')
  }

  let eventDate: string | null = null
  if (typeof req.event_date === 'string' && req.event_date.trim() !== '') {
    eventDate = parseDateOnly(req.event_date)
    if (!eventDate) {
      return errorResponse(400, 'Ngày sự kiện không hợp lệ')
    }
  }

  const desc = trimToNull(req.description)
  const cleanTags = dedupeValidUUIDs(req.person_ids)
  const id = newUUID()
  const now = nowUTC()

  try {
    await withTransaction(async (conn) => {
      await conn.execute(
        `INSERT INTO gallery_items (id, title, description, image_url, event_date, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, title, desc, imageUrl, eventDate, now, acc.user.id]
      )
      for (const pid of cleanTags) {
        await conn.execute(
          `INSERT IGNORE INTO gallery_item_persons (gallery_item_id, person_id) VALUES (?, ?)`,
          [id, pid]
        )
      }
    })

    return jsonResponse(
      {
        success: true,
        data: {
          id,
          title,
          description: desc,
          image_url: imageUrl,
          event_date: eventDate,
          created_at: formatTime(now),
          created_by: acc.user.id,
          storage_path: imageUrl,
          person_ids: cleanTags
        }
      },
      201
    )
  } catch (err) {
    console.error('[GiaPha] handleCreateGallery error:', err)
    return errorResponse(500, 'Không thể lưu ảnh vào album')
  }
}

export async function handleUpdateGallery(
  request: Request,
  itemId: string
): Promise<Response> {
  const id = itemId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID ảnh không hợp lệ')
  }

  let req: Record<string, unknown>
  try {
    req = (await request.json()) as Record<string, unknown>
  } catch {
    return errorResponse(400, 'Dữ liệu cập nhật ảnh không hợp lệ')
  }

  const title = typeof req.title === 'string' ? req.title.trim() : ''
  const imageUrl = typeof req.image_url === 'string' ? req.image_url.trim() : ''
  if (!title || title.length > 255) {
    return errorResponse(400, 'Tiêu đề ảnh không hợp lệ')
  }
  if (!imageUrl || imageUrl.length > 1024) {
    return errorResponse(400, 'Đường dẫn ảnh không hợp lệ')
  }

  let eventDate: string | null = null
  if (typeof req.event_date === 'string' && req.event_date.trim() !== '') {
    eventDate = parseDateOnly(req.event_date)
    if (!eventDate) {
      return errorResponse(400, 'Ngày sự kiện không hợp lệ')
    }
  }

  const replaceTags = Boolean(req.has_person_ids) || Array.isArray(req.person_ids)
  const cleanTags = dedupeValidUUIDs(req.person_ids)

  try {
    const found = await withTransaction<boolean>(async (conn) => {
      const [exists] = await conn.execute<RowDataPacket[]>(
        `SELECT 1 FROM gallery_items WHERE id = ? FOR UPDATE`,
        [id]
      )
      if (!exists[0]) return false

      await conn.execute(
        `UPDATE gallery_items SET title = ?, description = ?, image_url = ?, event_date = ? WHERE id = ?`,
        [title, trimToNull(req.description), imageUrl, eventDate, id]
      )
      if (replaceTags) {
        await conn.execute(
          `DELETE FROM gallery_item_persons WHERE gallery_item_id = ?`,
          [id]
        )
        for (const pid of cleanTags) {
          await conn.execute(
            `INSERT IGNORE INTO gallery_item_persons (gallery_item_id, person_id) VALUES (?, ?)`,
            [id, pid]
          )
        }
      }
      return true
    })

    if (!found) {
      return errorCodeResponse(404, 'GALLERY_NOT_UPDATED', 'Không tìm thấy ảnh')
    }
    return jsonResponse({ success: true, id })
  } catch (err) {
    console.error('[GiaPha] handleUpdateGallery error:', err)
    return errorResponse(500, 'Không thể cập nhật ảnh')
  }
}

export async function handleDeleteGallery(itemId: string): Promise<Response> {
  const id = itemId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID ảnh không hợp lệ')
  }

  try {
    const res = await execStatement(`DELETE FROM gallery_items WHERE id = ?`, [
      id
    ])
    if (res.affectedRows === 0) {
      return errorCodeResponse(
        404,
        'GALLERY_NOT_DELETED',
        'Không tìm thấy ảnh để xóa'
      )
    }
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleDeleteGallery error:', err)
    return errorResponse(500, 'Không thể xóa ảnh')
  }
}

async function handleValidatedUpload(
  request: Request,
  maxBytes: number,
  prefix: 'avatar' | 'gallery'
): Promise<Response> {
  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return errorResponse(400, 'Không thể đọc dữ liệu multipart')
  }

  let file: File | null = null
  for (const field of ['file', 'image', 'photo']) {
    const entry = formData.get(field)
    if (entry instanceof File) {
      file = entry
      break
    }
  }
  if (!file) {
    return errorResponse(400, 'Không tìm thấy file ảnh tải lên')
  }
  if (file.size > maxBytes) {
    return errorCodeResponse(
      413,
      'TOO_LARGE',
      `File vượt quá giới hạn ${Math.round(maxBytes / (1024 * 1024))} MB`
    )
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.byteLength > maxBytes) {
    return errorCodeResponse(
      413,
      'TOO_LARGE',
      `File vượt quá giới hạn ${Math.round(maxBytes / (1024 * 1024))} MB`
    )
  }

  const detected = detectImageType(bytes)
  if (!detected) {
    return errorCodeResponse(
      415,
      'UNSUPPORTED_TYPE',
      'Định dạng ảnh không hợp lệ (chỉ hỗ trợ JPEG, PNG, GIF, WebP)'
    )
  }

  const filename = `giapha_${prefix}_${Date.now()}_${newUUID().slice(0, 8)}.${detected.ext}`
  const urlObj = new URL(request.url)
  const providerParam =
    urlObj.searchParams.get('provider')?.trim() ||
    (typeof formData.get('provider') === 'string'
      ? String(formData.get('provider')).trim()
      : '')

  try {
    const uploaded = await uploadImageBytes({
      data: bytes,
      filename,
      mimeType: detected.mimeType,
      requestedProvider: providerParam
    })
    return jsonResponse({
      success: true,
      url: uploaded.url,
      path: uploaded.url,
      provider: uploaded.provider
    })
  } catch (err) {
    console.error('[GiaPha] uploadImageBytes error:', err)
    return errorResponse(
      502,
      `Lỗi upload ảnh: ${err instanceof Error ? err.message : String(err)}`
    )
  }
}

export function handleUploadAvatar(request: Request): Promise<Response> {
  return handleValidatedUpload(request, MAX_AVATAR_BYTES, 'avatar')
}

export function handleUploadGallery(request: Request): Promise<Response> {
  return handleValidatedUpload(request, MAX_GALLERY_BYTES, 'gallery')
}

// ── Health & Data Export / Restore / Append ────────────────────────────────

export async function handleHealth(): Promise<Response> {
  if (!isDirectSqlConfigured()) {
    return jsonResponse(
      { status: 'error', database: 'unconfigured', schemaReady: false },
      503
    )
  }
  try {
    const pool = await ensureReady()
    await pool.query(`SELECT 1 FROM users LIMIT 1`)
    return jsonResponse({
      status: 'ok',
      database: 'ok',
      schemaReady: true
    })
  } catch (err) {
    console.error('[GiaPha] handleHealth error:', err)
    return jsonResponse(
      { status: 'error', database: 'error', schemaReady: false },
      503
    )
  }
}

export async function handleExportData(): Promise<Response> {
  try {
    const [pRows, rRows, dRows, eRows, tRows] = await Promise.all([
      queryRows<RowDataPacket>(
        `SELECT ${PERSON_SELECT_COLUMNS} FROM persons ORDER BY created_at ASC, id ASC`
      ),
      queryRows<RowDataPacket>(
        `SELECT id, type, person_a, person_b, note, created_at, updated_at FROM relationships ORDER BY created_at ASC, id ASC`
      ),
      queryRows<RowDataPacket>(
        `SELECT person_id, phone_number, occupation, current_residence FROM person_details_private ORDER BY person_id ASC`
      ),
      queryRows<RowDataPacket>(
        `SELECT id, name, content, event_date, location, recurrence, created_by, created_at, updated_at FROM custom_events ORDER BY event_date ASC, id ASC`
      ),
      queryRows<RowDataPacket>(
        `SELECT gallery_item_id, person_id FROM gallery_item_persons ORDER BY gallery_item_id ASC, person_id ASC`
      )
    ])

    return jsonResponse({
      success: true,
      data: {
        persons: pRows.map(mapPersonRow),
        relationships: rRows.map(mapRelationshipRow),
        person_details_private: dRows.map((r) => ({
          person_id: String(r.person_id),
          phone_number: toNullableString(r.phone_number),
          occupation: toNullableString(r.occupation),
          current_residence: toNullableString(r.current_residence)
        })),
        custom_events: eRows.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          content: toNullableString(r.content),
          event_date: formatDateOnly(r.event_date) ?? '1970-01-01',
          location: toNullableString(r.location),
          recurrence: String(r.recurrence),
          created_by: toNullableString(r.created_by),
          created_at: formatTime(r.created_at),
          updated_at: formatTime(r.updated_at)
        })),
        gallery_item_persons: tRows.map((r) => ({
          gallery_item_id: String(r.gallery_item_id),
          person_id: String(r.person_id)
        }))
      }
    })
  } catch (err) {
    console.error('[GiaPha] handleExportData error:', err)
    return errorResponse(500, 'Không thể xuất dữ liệu gia phả')
  }
}

function validateRestorePayload(p: unknown): RestorePayload | string {
  if (!p || typeof p !== 'object') {
    return 'Invalid restore payload.'
  }
  const payload = p as Partial<RestorePayload>
  if (payload.version !== 1) {
    return `Unsupported restore payload version: ${String(payload.version)}.`
  }
  if (!payload.counts || typeof payload.counts !== 'object') {
    return 'Invalid restore payload: "counts" is missing.'
  }
  if (
    !Array.isArray(payload.persons) ||
    !Array.isArray(payload.relationships) ||
    !Array.isArray(payload.person_details_private) ||
    !Array.isArray(payload.custom_events)
  ) {
    return 'Invalid restore payload: missing table arrays.'
  }
  if (
    payload.counts.persons !== payload.persons.length ||
    payload.counts.relationships !== payload.relationships.length ||
    payload.counts.person_details_private !==
      payload.person_details_private.length ||
    payload.counts.custom_events !== payload.custom_events.length
  ) {
    return 'Invalid restore payload: row counts do not match.'
  }
  if (payload.persons.length === 0) {
    return 'Invalid restore payload: the backup has no members.'
  }
  if (
    payload.persons.length > MAX_RESTORE_PERSONS ||
    payload.relationships.length > MAX_RESTORE_RELATIONSHIPS ||
    payload.person_details_private.length > MAX_RESTORE_PRIVATE ||
    payload.custom_events.length > MAX_RESTORE_EVENTS
  ) {
    return 'Invalid restore payload: too many rows.'
  }
  if (
    Array.isArray(payload.gallery_item_persons) &&
    payload.gallery_item_persons.length > MAX_RESTORE_TAGS
  ) {
    return 'Invalid restore payload: too many rows.'
  }
  return payload as RestorePayload
}

async function runRestoreOrAppend(
  request: Request,
  acc: AuthenticatedAccount,
  replaceAll: boolean
): Promise<Response> {
  let raw: unknown
  try {
    raw = await request.json()
  } catch (err) {
    return errorResponse(
      400,
      `Invalid ${replaceAll ? 'restore' : 'import'} payload: ${err instanceof Error ? err.message : String(err)}`
    )
  }

  const validated = validateRestorePayload(raw)
  if (typeof validated === 'string') {
    return errorResponse(400, validated)
  }

  const BATCH = 200

  try {
    const counts = await withTransaction<RestoreCounts>(async (conn) => {
      let tagsToRestore: GalleryTagExport[] = []
      if (replaceAll) {
        if (Array.isArray(validated.gallery_item_persons)) {
          tagsToRestore = validated.gallery_item_persons
        } else {
          const [existingTags] = await conn.execute<RowDataPacket[]>(
            `SELECT gallery_item_id, person_id FROM gallery_item_persons`
          )
          tagsToRestore = existingTags.map((r) => ({
            gallery_item_id: String(r.gallery_item_id),
            person_id: String(r.person_id)
          }))
        }

        await conn.execute(`DELETE FROM custom_events`)
        await conn.execute(`DELETE FROM relationships`)
        await conn.execute(`DELETE FROM person_details_private`)
        await conn.execute(`DELETE FROM persons`)
      }

      const now = nowUTC()

      // 1. Persons
      for (let i = 0; i < validated.persons.length; i += BATCH) {
        const chunk = validated.persons.slice(i, i + BATCH)
        const placeholders: string[] = []
        const args: SqlParam[] = []
        for (const p of chunk) {
          if (
            !isValidUUID(p.id) ||
            typeof p.full_name !== 'string' ||
            !p.full_name.trim() ||
            !validateGender(p.gender)
          ) {
            throw new Error(`invalid person row: ${String(p.id)}`)
          }
          placeholders.push(
            '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
          )
          args.push(
            p.id.trim(),
            p.full_name.trim(),
            p.gender,
            p.birth_year ?? null,
            p.birth_month ?? null,
            p.birth_day ?? null,
            p.death_year ?? null,
            p.death_month ?? null,
            p.death_day ?? null,
            p.death_lunar_year ?? null,
            p.death_lunar_month ?? null,
            p.death_lunar_day ?? null,
            boolToInt(p.is_deceased),
            boolToInt(p.is_in_law),
            p.birth_order ?? null,
            p.generation ?? null,
            trimToNull(p.other_names),
            trimToNull(p.avatar_url),
            trimToNull(p.note),
            trimToNull(p.burial_place),
            now,
            now
          )
        }
        await conn.execute(
          `INSERT INTO persons (
            id, full_name, gender,
            birth_year, birth_month, birth_day,
            death_year, death_month, death_day,
            death_lunar_year, death_lunar_month, death_lunar_day,
            is_deceased, is_in_law, birth_order, generation,
            other_names, avatar_url, note, burial_place,
            created_at, updated_at
          ) VALUES ${placeholders.join(',')}`,
          args
        )
      }

      // 2. Relationships
      for (let i = 0; i < validated.relationships.length; i += BATCH) {
        const chunk = validated.relationships.slice(i, i + BATCH)
        const placeholders: string[] = []
        const args: SqlParam[] = []
        for (const rel of chunk) {
          if (
            !validateRelationshipType(rel.type) ||
            !isValidUUID(rel.person_a) ||
            !isValidUUID(rel.person_b) ||
            rel.person_a === rel.person_b
          ) {
            throw new Error('invalid relationship row in backup')
          }
          const relRaw = rel as unknown as {
            id?: unknown
            created_at?: unknown
          }
          const relId = isValidUUID(relRaw.id) ? relRaw.id : newUUID()
          const createdAt =
            typeof relRaw.created_at === 'string'
              ? parseISOOrTimestamp(relRaw.created_at) ?? now
              : now
          placeholders.push('(?,?,?,?,?,?,?)')
          args.push(
            relId,
            rel.type,
            rel.person_a,
            rel.person_b,
            trimToNull(rel.note),
            createdAt,
            now
          )
        }
        await conn.execute(
          `INSERT INTO relationships (id, type, person_a, person_b, note, created_at, updated_at) VALUES ${placeholders.join(',')}`,
          args
        )
      }

      // 3. Private details
      for (
        let i = 0;
        i < validated.person_details_private.length;
        i += BATCH
      ) {
        const chunk = validated.person_details_private.slice(i, i + BATCH)
        const placeholders: string[] = []
        const args: SqlParam[] = []
        for (const d of chunk) {
          if (!isValidUUID(d.person_id)) {
            throw new Error('invalid person_details_private row')
          }
          placeholders.push('(?,?,?,?,?,?)')
          args.push(
            d.person_id,
            trimToNull(d.phone_number),
            trimToNull(d.occupation),
            trimToNull(d.current_residence),
            now,
            now
          )
        }
        await conn.execute(
          `INSERT INTO person_details_private (person_id, phone_number, occupation, current_residence, created_at, updated_at) VALUES ${placeholders.join(',')}`,
          args
        )
      }

      // 4. Custom events
      for (let i = 0; i < validated.custom_events.length; i += BATCH) {
        const chunk = validated.custom_events.slice(i, i + BATCH)
        const placeholders: string[] = []
        const args: SqlParam[] = []
        for (const ev of chunk) {
          const evId = isValidUUID(ev.id) ? ev.id : newUUID()
          const evDate = parseDateOnly(ev.event_date)
          if (!evDate) {
            throw new Error(`invalid custom event date: ${String(ev.event_date)}`)
          }
          placeholders.push('(?,?,?,?,?,?,?,?,?)')
          args.push(
            evId,
            String(ev.name).trim(),
            trimToNull(ev.content),
            evDate,
            trimToNull(ev.location),
            validateRecurrence(ev.recurrence),
            acc.user.id,
            now,
            now
          )
        }
        await conn.execute(
          `INSERT INTO custom_events (id, name, content, event_date, location, recurrence, created_by, created_at, updated_at) VALUES ${placeholders.join(',')}`,
          args
        )
      }

      // 5. Gallery tags
      if (replaceAll && tagsToRestore.length > 0) {
        for (const tag of tagsToRestore) {
          if (
            !isValidUUID(tag.gallery_item_id) ||
            !isValidUUID(tag.person_id)
          ) {
            continue
          }
          await conn.execute(
            `INSERT IGNORE INTO gallery_item_persons (gallery_item_id, person_id)
             SELECT g.id, p.id FROM gallery_items g, persons p
             WHERE g.id = ? AND p.id = ?`,
            [tag.gallery_item_id, tag.person_id]
          )
        }
      }

      return {
        persons: validated.persons.length,
        relationships: validated.relationships.length,
        person_details_private: validated.person_details_private.length,
        custom_events: validated.custom_events.length
      }
    })

    return jsonResponse({ success: true, data: counts })
  } catch (err) {
    console.error('[GiaPha] restore/append error:', err)
    return errorResponse(
      400,
      err instanceof Error ? err.message : 'Restore failed'
    )
  }
}

export function handleRestoreBackup(
  request: Request,
  acc: AuthenticatedAccount
): Promise<Response> {
  return runRestoreOrAppend(request, acc, true)
}

export function handleAppendImport(
  request: Request,
  acc: AuthenticatedAccount
): Promise<Response> {
  return runRestoreOrAppend(request, acc, false)
}

