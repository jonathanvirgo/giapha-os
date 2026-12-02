import type { PoolConnection, RowDataPacket } from 'mysql2/promise'

import type { MergeSummaryResponse } from '@/lib/api/http'
import type { Gender, Person, Relationship } from '@/types'
import type { PrivateDetails } from '@/utils/privateDetails'

import {
  boolToInt,
  errorCodeResponse,
  errorResponse,
  formatTime,
  isValidUUID,
  jsonResponse,
  newUUID,
  nowUTC,
  parseISOOrTimestamp,
  toNullableInt,
  toNullableString,
  trimToNull
} from '../helpers'
import {
  execStatement,
  queryRows,
  withTransaction,
  type SqlParam
} from '../pool'
import type { AuthenticatedAccount } from './auth'

export const PERSON_SELECT_COLUMNS = `id, full_name, gender,
  birth_year, birth_month, birth_day,
  death_year, death_month, death_day,
  death_lunar_year, death_lunar_month, death_lunar_day,
  is_deceased, is_in_law, birth_order, generation,
  other_names, avatar_url, note, burial_place,
  created_at, updated_at`

export function mapPersonRow(row: RowDataPacket): Person {
  return {
    id: String(row.id),
    full_name: String(row.full_name),
    gender: String(row.gender) as Gender,
    birth_year: toNullableInt(row.birth_year),
    birth_month: toNullableInt(row.birth_month),
    birth_day: toNullableInt(row.birth_day),
    death_year: toNullableInt(row.death_year),
    death_month: toNullableInt(row.death_month),
    death_day: toNullableInt(row.death_day),
    death_lunar_year: toNullableInt(row.death_lunar_year),
    death_lunar_month: toNullableInt(row.death_lunar_month),
    death_lunar_day: toNullableInt(row.death_lunar_day),
    is_deceased: Number(row.is_deceased) === 1,
    is_in_law: Number(row.is_in_law) === 1,
    birth_order: toNullableInt(row.birth_order),
    generation: toNullableInt(row.generation),
    other_names: toNullableString(row.other_names),
    avatar_url: toNullableString(row.avatar_url),
    note: toNullableString(row.note),
    burial_place: toNullableString(row.burial_place),
    created_at: formatTime(row.created_at),
    updated_at: formatTime(row.updated_at)
  }
}

export function validateGender(g: unknown): g is Gender {
  return g === 'male' || g === 'female' || g === 'other'
}

export async function handleListPersons(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const q = url.searchParams
  const where: string[] = []
  const args: SqlParam[] = []

  const rawIds = q.get('ids')?.trim()
  if (rawIds) {
    const validIds = rawIds
      .split(',')
      .map((s) => s.trim())
      .filter((s) => isValidUUID(s))
    if (validIds.length === 0) {
      return jsonResponse({ success: true, data: [] })
    }
    where.push(`id IN (${validIds.map(() => '?').join(',')})`)
    args.push(...validIds)
  }

  if (q.get('events_only') === 'true') {
    where.push(
      '(birth_month IS NOT NULL OR death_month IS NOT NULL OR death_lunar_month IS NOT NULL)'
    )
  }
  if (q.get('lunar_only') === 'true') {
    where.push(
      'death_year IS NOT NULL AND death_month IS NOT NULL AND death_day IS NOT NULL AND death_lunar_year IS NOT NULL AND death_lunar_month IS NOT NULL AND death_lunar_day IS NOT NULL'
    )
  }

  let orderClause = 'ORDER BY (birth_year IS NULL) ASC, birth_year ASC, id ASC'
  switch (q.get('order')) {
    case 'full_name':
      orderClause = 'ORDER BY full_name ASC, id ASC'
      break
    case 'created_at':
      orderClause = 'ORDER BY created_at ASC, id ASC'
      break
    case 'id':
      orderClause = 'ORDER BY id ASC'
      break
  }

  const sql = `SELECT ${PERSON_SELECT_COLUMNS} FROM persons${
    where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
  } ${orderClause}`

  try {
    const rows = await queryRows<RowDataPacket>(sql, args)
    return jsonResponse({ success: true, data: rows.map(mapPersonRow) })
  } catch (err) {
    console.error('[GiaPha] handleListPersons error:', err)
    return errorResponse(500, 'Không thể tải danh sách thành viên')
  }
}

async function loadPrivateDetailsById(
  personId: string
): Promise<(PrivateDetails & { person_id: string }) | null> {
  const rows = await queryRows<RowDataPacket>(
    `SELECT phone_number, occupation, current_residence FROM person_details_private WHERE person_id = ?`,
    [personId]
  )
  const r = rows[0]
  if (!r) return null
  return {
    person_id: personId,
    phone_number: toNullableString(r.phone_number),
    occupation: toNullableString(r.occupation),
    current_residence: toNullableString(r.current_residence)
  }
}

export async function handleGetPerson(
  request: Request,
  acc: AuthenticatedAccount,
  personId: string
): Promise<Response> {
  const id = personId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID thành viên không hợp lệ')
  }

  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT ${PERSON_SELECT_COLUMNS} FROM persons WHERE id = ?`,
      [id]
    )
    if (!rows[0]) {
      return errorResponse(404, 'Không tìm thấy thành viên')
    }

    const person = mapPersonRow(rows[0])
    let privateDetails: (PrivateDetails & { person_id: string }) | null = null
    const url = new URL(request.url)
    if (
      url.searchParams.get('include_private') === 'true' &&
      acc.profile.role === 'admin' &&
      acc.profile.is_active
    ) {
      privateDetails = await loadPrivateDetailsById(id)
      if (privateDetails) {
        person.phone_number = privateDetails.phone_number
        person.occupation = privateDetails.occupation
        person.current_residence = privateDetails.current_residence
      }
    }

    return jsonResponse({
      success: true,
      data: person,
      private_details: privateDetails
    })
  } catch (err) {
    console.error('[GiaPha] handleGetPerson error:', err)
    return errorResponse(500, 'Lỗi tải thông tin thành viên')
  }
}

export async function handleCreatePerson(request: Request): Promise<Response> {
  let req: Record<string, unknown>
  try {
    req = (await request.json()) as Record<string, unknown>
  } catch {
    return errorResponse(400, 'Dữ liệu thành viên không hợp lệ')
  }

  const fullName = typeof req.full_name === 'string' ? req.full_name.trim() : ''
  if (!fullName || fullName.length > 255) {
    return errorResponse(400, 'Họ tên không hợp lệ')
  }
  if (!validateGender(req.gender)) {
    return errorResponse(400, 'Giới tính không hợp lệ')
  }

  const id = newUUID()
  const now = nowUTC()

  try {
    await execStatement(
      `INSERT INTO persons (
        id, full_name, gender,
        birth_year, birth_month, birth_day,
        death_year, death_month, death_day,
        death_lunar_year, death_lunar_month, death_lunar_day,
        is_deceased, is_in_law, birth_order, generation,
        other_names, avatar_url, note, burial_place,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        fullName,
        req.gender,
        toNullableInt(req.birth_year),
        toNullableInt(req.birth_month),
        toNullableInt(req.birth_day),
        toNullableInt(req.death_year),
        toNullableInt(req.death_month),
        toNullableInt(req.death_day),
        toNullableInt(req.death_lunar_year),
        toNullableInt(req.death_lunar_month),
        toNullableInt(req.death_lunar_day),
        boolToInt(req.is_deceased),
        boolToInt(req.is_in_law),
        toNullableInt(req.birth_order),
        toNullableInt(req.generation),
        trimToNull(req.other_names),
        trimToNull(req.avatar_url),
        trimToNull(req.note),
        trimToNull(req.burial_place),
        now,
        now
      ]
    )

    const rows = await queryRows<RowDataPacket>(
      `SELECT ${PERSON_SELECT_COLUMNS} FROM persons WHERE id = ?`,
      [id]
    )
    if (!rows[0]) {
      return errorResponse(
        500,
        'Đã tạo thành viên nhưng không thể đọc lại dữ liệu'
      )
    }
    return jsonResponse({ success: true, data: mapPersonRow(rows[0]) }, 201)
  } catch (err) {
    console.error('[GiaPha] handleCreatePerson error:', err)
    return errorResponse(500, 'Không thể tạo thành viên mới')
  }
}

export async function handleUpdatePerson(
  request: Request,
  personId: string
): Promise<Response> {
  const id = personId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID thành viên không hợp lệ')
  }

  let raw: Record<string, unknown>
  try {
    raw = (await request.json()) as Record<string, unknown>
  } catch {
    return errorResponse(400, 'Dữ liệu cập nhật không hợp lệ')
  }
  if (!raw || typeof raw !== 'object' || Object.keys(raw).length === 0) {
    return errorResponse(400, 'Không có trường nào cần cập nhật')
  }

  const sets: string[] = []
  const args: SqlParam[] = []

  if ('full_name' in raw) {
    const s = typeof raw.full_name === 'string' ? raw.full_name.trim() : ''
    if (!s || s.length > 255) {
      return errorResponse(400, 'Họ tên không hợp lệ')
    }
    sets.push('full_name = ?')
    args.push(s)
  }

  if ('gender' in raw) {
    if (!validateGender(raw.gender)) {
      return errorResponse(400, 'Giới tính không hợp lệ')
    }
    sets.push('gender = ?')
    args.push(raw.gender)
  }

  for (const intCol of [
    'birth_year',
    'birth_month',
    'birth_day',
    'death_year',
    'death_month',
    'death_day',
    'death_lunar_year',
    'death_lunar_month',
    'death_lunar_day',
    'birth_order',
    'generation'
  ]) {
    if (intCol in raw) {
      const val = raw[intCol]
      if (val !== null && (typeof val !== 'number' || !Number.isInteger(val))) {
        return errorResponse(400, `Giá trị số không hợp lệ ở trường ${intCol}`)
      }
      sets.push(`${intCol} = ?`)
      args.push(val)
    }
  }

  for (const boolCol of ['is_deceased', 'is_in_law']) {
    if (boolCol in raw) {
      if (typeof raw[boolCol] !== 'boolean') {
        return errorResponse(
          400,
          `Giá trị boolean không hợp lệ ở trường ${boolCol}`
        )
      }
      sets.push(`${boolCol} = ?`)
      args.push(boolToInt(raw[boolCol]))
    }
  }

  for (const strCol of ['other_names', 'avatar_url', 'note', 'burial_place']) {
    if (strCol in raw) {
      const val = raw[strCol]
      if (val !== null && typeof val !== 'string') {
        return errorResponse(
          400,
          `Giá trị chuỗi không hợp lệ ở trường ${strCol}`
        )
      }
      sets.push(`${strCol} = ?`)
      args.push(trimToNull(val))
    }
  }

  if (sets.length === 0) {
    return errorResponse(400, 'Không có trường hợp lệ để cập nhật')
  }

  let expectedUpdatedAt: Date | null = null
  if (
    typeof raw.expected_updated_at === 'string' &&
    raw.expected_updated_at.trim() !== ''
  ) {
    expectedUpdatedAt = parseISOOrTimestamp(raw.expected_updated_at)
    if (!expectedUpdatedAt) {
      return errorResponse(400, 'expected_updated_at không hợp lệ')
    }
  }

  const now = nowUTC()
  sets.push('updated_at = ?')
  args.push(now)

  let whereSql = 'WHERE id = ?'
  args.push(id)
  if (expectedUpdatedAt) {
    whereSql += ' AND updated_at = ?'
    args.push(expectedUpdatedAt)
  }

  try {
    const res = await execStatement(
      `UPDATE persons SET ${sets.join(', ')} ${whereSql}`,
      args
    )
    if (res.affectedRows === 0) {
      const checkRows = await queryRows<RowDataPacket>(
        `SELECT updated_at FROM persons WHERE id = ?`,
        [id]
      )
      if (!checkRows[0]) {
        return errorCodeResponse(
          404,
          'PERSON_NOT_UPDATED',
          'Không tìm thấy thành viên'
        )
      }
      if (expectedUpdatedAt) {
        const dbTime = new Date(checkRows[0].updated_at).getTime()
        if (dbTime !== expectedUpdatedAt.getTime()) {
          return errorCodeResponse(
            409,
            'PERSON_CHANGED',
            'Thành viên vừa được người khác chỉnh sửa'
          )
        }
      }
    }

    const updatedRows = await queryRows<RowDataPacket>(
      `SELECT ${PERSON_SELECT_COLUMNS} FROM persons WHERE id = ?`,
      [id]
    )
    if (!updatedRows[0]) {
      return errorCodeResponse(
        404,
        'PERSON_NOT_UPDATED',
        'Không tìm thấy thành viên'
      )
    }

    return jsonResponse({ success: true, data: mapPersonRow(updatedRows[0]) })
  } catch (err) {
    console.error('[GiaPha] handleUpdatePerson error:', err)
    return errorResponse(500, 'Không thể cập nhật thành viên')
  }
}

export async function handleDeletePerson(personId: string): Promise<Response> {
  const id = personId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID thành viên không hợp lệ')
  }

  try {
    const rels = await queryRows<RowDataPacket>(
      `SELECT COUNT(*) AS c FROM relationships WHERE person_a = ? OR person_b = ?`,
      [id, id]
    )
    if (Number(rels[0]?.c ?? 0) > 0) {
      return errorCodeResponse(
        409,
        'MEMBER_HAS_RELATIONSHIPS',
        'Không thể xóa thành viên vẫn còn mối quan hệ trong gia phả'
      )
    }

    const res = await execStatement(`DELETE FROM persons WHERE id = ?`, [id])
    if (res.affectedRows === 0) {
      return errorCodeResponse(
        404,
        'PERSON_NOT_DELETED',
        'Không tìm thấy thành viên để xóa'
      )
    }

    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleDeletePerson error:', err)
    return errorResponse(500, 'Không thể xóa thành viên')
  }
}

export async function handleGetPrivateDetails(
  personId: string
): Promise<Response> {
  const id = personId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID thành viên không hợp lệ')
  }

  try {
    const pd = await loadPrivateDetailsById(id)
    return jsonResponse({ success: true, data: pd })
  } catch (err) {
    console.error('[GiaPha] handleGetPrivateDetails error:', err)
    return errorResponse(500, 'Không thể tải thông tin riêng tư')
  }
}

export async function handleUpsertPrivateDetails(
  request: Request,
  personId: string
): Promise<Response> {
  const id = personId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID thành viên không hợp lệ')
  }

  let req: {
    phone_number?: unknown
    occupation?: unknown
    current_residence?: unknown
  }
  try {
    req = (await request.json()) as typeof req
  } catch {
    return errorResponse(400, 'Dữ liệu thông tin riêng tư không hợp lệ')
  }

  const phone = trimToNull(req.phone_number)
  const occ = trimToNull(req.occupation)
  const res = trimToNull(req.current_residence)

  try {
    if (phone === null && occ === null && res === null) {
      await execStatement(
        `DELETE FROM person_details_private WHERE person_id = ?`,
        [id]
      )
      return jsonResponse({ success: true, data: null })
    }

    const now = nowUTC()
    await execStatement(
      `INSERT INTO person_details_private (person_id, phone_number, occupation, current_residence, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         phone_number = VALUES(phone_number),
         occupation = VALUES(occupation),
         current_residence = VALUES(current_residence),
         updated_at = VALUES(updated_at)`,
      [id, phone, occ, res, now, now]
    )
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleUpsertPrivateDetails error:', err)
    return errorResponse(500, 'Không thể lưu thông tin riêng tư')
  }
}

export async function handleDeletePrivateDetails(
  personId: string
): Promise<Response> {
  const id = personId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID thành viên không hợp lệ')
  }

  try {
    await execStatement(
      `DELETE FROM person_details_private WHERE person_id = ?`,
      [id]
    )
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleDeletePrivateDetails error:', err)
    return errorResponse(500, 'Không thể xóa thông tin riêng tư')
  }
}

export async function handleUpdateGenerations(
  request: Request
): Promise<Response> {
  let body: { updates?: unknown }
  try {
    body = (await request.json()) as { updates?: unknown }
  } catch {
    return errorResponse(
      400,
      'Invalid generation updates: expected a JSON array.'
    )
  }
  if (!Array.isArray(body.updates)) {
    return errorResponse(
      400,
      'Invalid generation updates: expected a JSON array.'
    )
  }
  if (body.updates.length === 0) {
    return jsonResponse({ success: true, updated: 0 })
  }

  interface GenItem {
    id: string
    hasGen: boolean
    generation: number | null
    hasOrder: boolean
    birthOrder: number | null
    hasInLaw: boolean
    isInLaw: boolean | null
  }

  const items: GenItem[] = []
  const seen = new Set<string>()
  for (const rawEntry of body.updates) {
    if (!rawEntry || typeof rawEntry !== 'object') {
      return errorResponse(
        400,
        'Invalid generation updates: every row needs a valid "id".'
      )
    }
    const entry = rawEntry as Record<string, unknown>
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    if (!isValidUUID(id)) {
      return errorResponse(
        400,
        'Invalid generation updates: every row needs a valid "id".'
      )
    }
    if (seen.has(id)) {
      return errorResponse(
        400,
        'Invalid generation updates: a member is listed twice.'
      )
    }
    seen.add(id)

    const item: GenItem = {
      id,
      hasGen: 'generation' in entry,
      generation: null,
      hasOrder: 'birth_order' in entry,
      birthOrder: null,
      hasInLaw: 'is_in_law' in entry,
      isInLaw: null
    }
    if (item.hasGen) {
      if (
        entry.generation !== null &&
        (typeof entry.generation !== 'number' ||
          !Number.isInteger(entry.generation))
      ) {
        return errorResponse(400, 'Invalid generation value.')
      }
      item.generation = entry.generation as number | null
    }
    if (item.hasOrder) {
      if (
        entry.birth_order !== null &&
        (typeof entry.birth_order !== 'number' ||
          !Number.isInteger(entry.birth_order))
      ) {
        return errorResponse(400, 'Invalid birth_order value.')
      }
      item.birthOrder = entry.birth_order as number | null
    }
    if (item.hasInLaw) {
      if (entry.is_in_law !== null && typeof entry.is_in_law !== 'boolean') {
        return errorResponse(400, 'Invalid is_in_law value.')
      }
      item.isInLaw = entry.is_in_law as boolean | null
    }
    items.push(item)
  }

  try {
    const updated = await withTransaction<number>(async (conn) => {
      const now = nowUTC()
      for (const item of items) {
        const [exists] = await conn.execute<RowDataPacket[]>(
          `SELECT 1 FROM persons WHERE id = ? FOR UPDATE`,
          [item.id]
        )
        if (!exists[0]) {
          throw new Error(
            `Updated 0 of ${items.length} members: some were deleted meanwhile or you may not edit them. Nothing was changed.`
          )
        }
        const sets: string[] = []
        const args: SqlParam[] = []
        if (item.hasGen) {
          sets.push('generation = ?')
          args.push(item.generation)
        }
        if (item.hasOrder) {
          sets.push('birth_order = ?')
          args.push(item.birthOrder)
        }
        if (item.hasInLaw && item.isInLaw !== null) {
          sets.push('is_in_law = ?')
          args.push(boolToInt(item.isInLaw))
        }
        if (sets.length > 0) {
          sets.push('updated_at = ?')
          args.push(now, item.id)
          await conn.execute(
            `UPDATE persons SET ${sets.join(', ')} WHERE id = ?`,
            args
          )
        }
      }
      return items.length
    })

    return jsonResponse({ success: true, updated })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể cập nhật thế hệ'
    return errorResponse(409, msg)
  }
}

export async function handleLunarRecompute(
  request: Request
): Promise<Response> {
  let body: { rows?: unknown }
  try {
    body = (await request.json()) as { rows?: unknown }
  } catch {
    return errorResponse(400, 'Dữ liệu tính lại ngày giỗ không hợp lệ')
  }
  const rows = Array.isArray(body.rows) ? body.rows : []

  let updated = 0
  let failed = 0
  const now = nowUTC()

  for (const rawRow of rows) {
    if (!rawRow || typeof rawRow !== 'object') {
      failed++
      continue
    }
    const r = rawRow as Record<string, unknown>
    const id = typeof r.id === 'string' ? r.id.trim() : ''
    if (!isValidUUID(id)) {
      failed++
      continue
    }
    try {
      const res = await execStatement(
        `UPDATE persons
         SET death_lunar_year = ?, death_lunar_month = ?, death_lunar_day = ?, updated_at = ?
         WHERE id = ?
           AND death_year = ? AND death_month = ? AND death_day = ?
           AND death_lunar_year = ? AND death_lunar_month = ? AND death_lunar_day = ?`,
        [
          toNullableInt(r.new_lunar_year),
          toNullableInt(r.new_lunar_month),
          toNullableInt(r.new_lunar_day),
          now,
          id,
          toNullableInt(r.death_year),
          toNullableInt(r.death_month),
          toNullableInt(r.death_day),
          toNullableInt(r.stored_lunar_year),
          toNullableInt(r.stored_lunar_month),
          toNullableInt(r.stored_lunar_day)
        ]
      )
      if (res.affectedRows > 0) updated++
    } catch {
      failed++
    }
  }

  return jsonResponse({
    success: true,
    updated,
    failed,
    skipped: rows.length - updated - failed
  })
}

function mergeOtherNames(
  keepFull: string,
  keepOther: string | null,
  dropFull: string,
  dropOther: string | null
): string | null {
  const names: string[] = []
  const seen = new Set<string>()
  const keepFullLower = keepFull.trim().toLowerCase()

  const add = (raw: string, skipMatchFull: boolean) => {
    const n = raw.trim()
    if (!n) return
    const lower = n.toLowerCase()
    if (skipMatchFull && lower === keepFullLower) return
    if (seen.has(lower)) return
    seen.add(lower)
    names.push(n)
  }

  if (keepOther) {
    for (const part of keepOther.split(',')) add(part, false)
  }
  if (dropFull.trim().toLowerCase() !== keepFullLower) {
    add(dropFull, true)
  }
  if (dropOther) {
    for (const part of dropOther.split(',')) add(part, true)
  }
  return names.length === 0 ? null : names.join(', ')
}

function mergeNotes(
  keepNote: string | null,
  dropNote: string | null
): string | null {
  const k = keepNote ?? ''
  const d = dropNote ?? ''
  if (k.trim() === '') return d.trim() === '' ? null : d
  if (d.trim() === '') return keepNote
  return `${k}\n${d}`
}

async function loadTxRelationshipsFor(
  conn: PoolConnection,
  personId: string
): Promise<Array<Pick<Relationship, 'id' | 'type' | 'person_a' | 'person_b'>>> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT id, type, person_a, person_b FROM relationships WHERE person_a = ? OR person_b = ?`,
    [personId, personId]
  )
  return rows.map((r) => ({
    id: String(r.id),
    type: String(r.type) as Relationship['type'],
    person_a: String(r.person_a),
    person_b: String(r.person_b)
  }))
}

async function loadTxPrivate(
  conn: PoolConnection,
  personId: string
): Promise<PrivateDetails | null> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT phone_number, occupation, current_residence FROM person_details_private WHERE person_id = ?`,
    [personId]
  )
  if (!rows[0]) return null
  return {
    phone_number: toNullableString(rows[0].phone_number),
    occupation: toNullableString(rows[0].occupation),
    current_residence: toNullableString(rows[0].current_residence)
  }
}

function pickNonEmpty(
  keep: string | null | undefined,
  drop: string | null | undefined
): [string | null, number] {
  const k = keep?.trim() ?? ''
  const d = drop?.trim() ?? ''
  if (!k && d) return [d, 1]
  if (k) return [k, 0]
  return [null, 0]
}

export async function handleMergePersons(request: Request): Promise<Response> {
  let req: { keep_id?: unknown; drop_id?: unknown }
  try {
    req = (await request.json()) as { keep_id?: unknown; drop_id?: unknown }
  } catch {
    return errorResponse(400, 'Dữ liệu gộp thành viên không hợp lệ')
  }

  const keepId = typeof req.keep_id === 'string' ? req.keep_id.trim() : ''
  const dropId = typeof req.drop_id === 'string' ? req.drop_id.trim() : ''
  if (!isValidUUID(keepId) || !isValidUUID(dropId) || keepId === dropId) {
    return errorResponse(400, 'Merge needs two different members.')
  }

  try {
    const summary = await withTransaction<MergeSummaryResponse | null>(
      async (conn) => {
        const [firstId, secondId] =
          keepId < dropId ? [keepId, dropId] : [dropId, keepId]
        const [r1] = await conn.execute<RowDataPacket[]>(
          `SELECT ${PERSON_SELECT_COLUMNS} FROM persons WHERE id = ? FOR UPDATE`,
          [firstId]
        )
        const [r2] = await conn.execute<RowDataPacket[]>(
          `SELECT ${PERSON_SELECT_COLUMNS} FROM persons WHERE id = ? FOR UPDATE`,
          [secondId]
        )
        if (!r1[0] || !r2[0]) return null

        const firstRow = mapPersonRow(r1[0])
        const secondRow = mapPersonRow(r2[0])
        const keepRow = firstRow.id === keepId ? firstRow : secondRow
        const dropRow = firstRow.id === keepId ? secondRow : firstRow

        const [pairDel] = await conn.execute(
          `DELETE FROM relationships WHERE (person_a = ? AND person_b = ?) OR (person_a = ? AND person_b = ?)`,
          [keepId, dropId, dropId, keepId]
        )
        const droppedPair =
          (pairDel as { affectedRows?: number }).affectedRows ?? 0

        const keepRels = await loadTxRelationshipsFor(conn, keepId)
        const dropRels = await loadTxRelationshipsFor(conn, dropId)

        const hasKeepLink = (
          type: Relationship['type'],
          a: string,
          b: string
        ) =>
          keepRels.some(
            (k) =>
              k.type === type &&
              ((k.person_a === a && k.person_b === b) ||
                (type === 'marriage' && k.person_a === b && k.person_b === a))
          )

        let droppedDup = 0
        let moved = 0
        const now = nowUTC()
        for (const dr of dropRels) {
          const newA = dr.person_a === dropId ? keepId : dr.person_a
          const newB = dr.person_b === dropId ? keepId : dr.person_b
          if (hasKeepLink(dr.type, newA, newB)) {
            await conn.execute(`DELETE FROM relationships WHERE id = ?`, [
              dr.id
            ])
            droppedDup++
          } else {
            await conn.execute(
              `UPDATE relationships SET person_a = ?, person_b = ?, updated_at = ? WHERE id = ?`,
              [newA, newB, now, dr.id]
            )
            keepRels.push({
              id: dr.id,
              type: dr.type,
              person_a: newA,
              person_b: newB
            })
            moved++
          }
        }

        const keepPriv = await loadTxPrivate(conn, keepId)
        const dropPriv = await loadTxPrivate(conn, dropId)
        let detailsFilled = 0
        if (dropPriv) {
          if (!keepPriv) {
            await conn.execute(
              `UPDATE person_details_private SET person_id = ?, updated_at = ? WHERE person_id = ?`,
              [keepId, now, dropId]
            )
          } else {
            const [phone, pFilled] = pickNonEmpty(
              keepPriv.phone_number,
              dropPriv.phone_number
            )
            const [occ, oFilled] = pickNonEmpty(
              keepPriv.occupation,
              dropPriv.occupation
            )
            const [res, rFilled] = pickNonEmpty(
              keepPriv.current_residence,
              dropPriv.current_residence
            )
            detailsFilled = pFilled + oFilled + rFilled
            await conn.execute(
              `UPDATE person_details_private SET phone_number = ?, occupation = ?, current_residence = ?, updated_at = ? WHERE person_id = ?`,
              [phone, occ, res, now, keepId]
            )
          }
        }

        let personFilled = 0
        const pickNum = (k: number | null, d: number | null): number | null => {
          if (k === null && d !== null) {
            personFilled++
            return d
          }
          return k
        }

        const newOtherNames = mergeOtherNames(
          keepRow.full_name,
          keepRow.other_names,
          dropRow.full_name,
          dropRow.other_names
        )
        if (newOtherNames !== keepRow.other_names) personFilled++

        const newNote = mergeNotes(keepRow.note, dropRow.note)
        if (newNote !== keepRow.note) personFilled++

        const birthYear = pickNum(keepRow.birth_year, dropRow.birth_year)
        const birthMonth = pickNum(keepRow.birth_month, dropRow.birth_month)
        const birthDay = pickNum(keepRow.birth_day, dropRow.birth_day)
        const deathYear = pickNum(keepRow.death_year, dropRow.death_year)
        const deathMonth = pickNum(keepRow.death_month, dropRow.death_month)
        const deathDay = pickNum(keepRow.death_day, dropRow.death_day)
        const deathLunarYear = pickNum(
          keepRow.death_lunar_year,
          dropRow.death_lunar_year
        )
        const deathLunarMonth = pickNum(
          keepRow.death_lunar_month,
          dropRow.death_lunar_month
        )
        const deathLunarDay = pickNum(
          keepRow.death_lunar_day,
          dropRow.death_lunar_day
        )
        const birthOrder = pickNum(keepRow.birth_order, dropRow.birth_order)
        const generation = pickNum(keepRow.generation, dropRow.generation)

        let avatarUrl = keepRow.avatar_url
        if (avatarUrl === null && dropRow.avatar_url !== null) {
          avatarUrl = dropRow.avatar_url
          personFilled++
        }
        const [burialPlace, bFilled] = pickNonEmpty(
          keepRow.burial_place,
          dropRow.burial_place
        )
        personFilled += bFilled

        const isDeceased = keepRow.is_deceased || dropRow.is_deceased
        if (!keepRow.is_deceased && dropRow.is_deceased) personFilled++
        const isInLaw = keepRow.is_in_law || dropRow.is_in_law
        if (!keepRow.is_in_law && dropRow.is_in_law) personFilled++

        await conn.execute(
          `UPDATE persons
           SET birth_year = ?, birth_month = ?, birth_day = ?,
               death_year = ?, death_month = ?, death_day = ?,
               death_lunar_year = ?, death_lunar_month = ?, death_lunar_day = ?,
               is_deceased = ?, is_in_law = ?, birth_order = ?, generation = ?,
               other_names = ?, avatar_url = ?, burial_place = ?, note = ?, updated_at = ?
           WHERE id = ?`,
          [
            birthYear,
            birthMonth,
            birthDay,
            deathYear,
            deathMonth,
            deathDay,
            deathLunarYear,
            deathLunarMonth,
            deathLunarDay,
            boolToInt(isDeceased),
            boolToInt(isInLaw),
            birthOrder,
            generation,
            newOtherNames,
            avatarUrl,
            burialPlace,
            newNote,
            now,
            keepId
          ]
        )

        await conn.execute(
          `INSERT IGNORE INTO gallery_item_persons (gallery_item_id, person_id)
           SELECT gallery_item_id, ? FROM gallery_item_persons WHERE person_id = ?`,
          [keepId, dropId]
        )
        await conn.execute(`DELETE FROM persons WHERE id = ?`, [dropId])

        return {
          relationships_moved: moved,
          relationships_dropped: droppedPair + droppedDup,
          details_fields_filled: detailsFilled,
          person_fields_filled: personFilled
        }
      }
    )

    if (!summary) {
      return errorResponse(404, 'Thành viên không còn tồn tại')
    }
    return jsonResponse({ success: true, data: summary })
  } catch (err) {
    console.error('[GiaPha] handleMergePersons error:', err)
    return errorResponse(
      400,
      err instanceof Error ? err.message : 'Lỗi gộp thành viên'
    )
  }
}
