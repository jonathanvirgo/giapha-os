import bcrypt from 'bcryptjs'
import type { RowDataPacket } from 'mysql2/promise'

import type { AdminUserData, UserRole } from '@/types'

import {
  boolToInt,
  errorCodeResponse,
  errorResponse,
  formatTime,
  isDuplicateKeyError,
  isValidUUID,
  jsonResponse,
  newUUID,
  nowUTC
} from '../helpers'
import { execStatement, queryRows, withTransaction } from '../pool'
import type { AuthenticatedAccount } from './auth'

const VALID_ROLES = new Set(['admin', 'editor', 'member'])

function isValidEmail(email: string): boolean {
  if (email.length < 3 || email.length > 254) return false
  const at = email.indexOf('@')
  return at >= 1 && at < email.length - 2 && email.slice(at + 1).includes('.')
}

export async function handleAdminListUsers(): Promise<Response> {
  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT id, email, role, is_active, created_at FROM users ORDER BY created_at DESC`
    )
    const data: AdminUserData[] = rows.map((r) => ({
      id: String(r.id),
      email: String(r.email),
      role: String(r.role) as UserRole,
      is_active: Number(r.is_active) === 1,
      created_at: formatTime(r.created_at)
    }))
    return jsonResponse({ success: true, data })
  } catch (err) {
    console.error('[GiaPha] handleAdminListUsers error:', err)
    return errorResponse(500, 'Không thể tải danh sách người dùng')
  }
}

export async function handleAdminCreateUser(
  request: Request
): Promise<Response> {
  let body: {
    email?: unknown
    password?: unknown
    role?: unknown
    is_active?: unknown
  }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return errorResponse(400, 'Dữ liệu không hợp lệ')
  }

  const email =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const role = typeof body.role === 'string' && body.role ? body.role : 'member'
  const isActive = Boolean(body.is_active)

  if (!isValidEmail(email)) {
    return errorResponse(400, 'Invalid email.')
  }
  if (password.length < 8) {
    return errorResponse(400, 'Password must be at least 8 characters.')
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    return errorResponse(400, 'Password must be at most 72 bytes.')
  }
  if (!VALID_ROLES.has(role)) {
    return errorResponse(400, 'Invalid role.')
  }

  const passwordHash = await bcrypt.hash(password, 10)
  const id = newUUID()
  const now = nowUTC()

  try {
    await execStatement(
      `INSERT INTO users (id, email, password_hash, role, is_active, email_verified_at, session_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [id, email, passwordHash, role, boolToInt(isActive), now, now, now]
    )
    return jsonResponse({ success: true, id }, 201)
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      return errorCodeResponse(409, '23505', 'User email already exists.')
    }
    console.error('[GiaPha] handleAdminCreateUser error:', err)
    return errorResponse(500, 'Không thể tạo người dùng')
  }
}

export async function handleAdminSetUserRole(
  request: Request,
  acc: AuthenticatedAccount,
  targetId: string
): Promise<Response> {
  const id = targetId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID người dùng không hợp lệ')
  }
  if (id === acc.user.id) {
    return errorResponse(400, 'Cannot change your own role.')
  }

  let body: { role?: unknown }
  try {
    body = (await request.json()) as { role?: unknown }
  } catch {
    return errorResponse(400, 'Dữ liệu không hợp lệ')
  }
  const role = typeof body.role === 'string' ? body.role : ''
  if (!VALID_ROLES.has(role)) {
    return errorResponse(400, 'Vai trò không hợp lệ')
  }

  try {
    const outcome = await withTransaction<'ok' | 'not_found' | 'last_admin'>(
      async (conn) => {
        const [rows] = await conn.execute<RowDataPacket[]>(
          `SELECT role FROM users WHERE id = ? FOR UPDATE`,
          [id]
        )
        if (!rows[0]) return 'not_found'

        if (role !== 'admin' && String(rows[0].role) === 'admin') {
          const [cnt] = await conn.execute<RowDataPacket[]>(
            `SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND is_active = 1`
          )
          if (Number(cnt[0]?.c ?? 0) <= 1) return 'last_admin'
        }

        await conn.execute(
          `UPDATE users SET role = ?, updated_at = ? WHERE id = ?`,
          [role, nowUTC(), id]
        )
        return 'ok'
      }
    )

    if (outcome === 'not_found') {
      return errorResponse(404, 'Không tìm thấy người dùng')
    }
    if (outcome === 'last_admin') {
      return errorResponse(400, 'Cannot remove the last active administrator.')
    }
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleAdminSetUserRole error:', err)
    return errorResponse(500, 'Không thể cập nhật vai trò')
  }
}

export async function handleAdminSetUserStatus(
  request: Request,
  acc: AuthenticatedAccount,
  targetId: string
): Promise<Response> {
  const id = targetId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID người dùng không hợp lệ')
  }
  if (id === acc.user.id) {
    return errorResponse(400, 'Cannot change your own active status.')
  }

  let body: { is_active?: unknown }
  try {
    body = (await request.json()) as { is_active?: unknown }
  } catch {
    return errorResponse(400, 'Dữ liệu không hợp lệ')
  }
  if (typeof body.is_active !== 'boolean') {
    return errorResponse(400, 'Dữ liệu không hợp lệ')
  }
  const isActive = body.is_active

  try {
    const outcome = await withTransaction<'ok' | 'not_found' | 'last_admin'>(
      async (conn) => {
        const [rows] = await conn.execute<RowDataPacket[]>(
          `SELECT role, locked_at FROM users WHERE id = ? FOR UPDATE`,
          [id]
        )
        if (!rows[0]) return 'not_found'

        if (!isActive && String(rows[0].role) === 'admin') {
          const [cnt] = await conn.execute<RowDataPacket[]>(
            `SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND is_active = 1`
          )
          if (Number(cnt[0]?.c ?? 0) <= 1) return 'last_admin'
        }

        const now = nowUTC()
        if (isActive) {
          await conn.execute(
            `UPDATE users SET is_active = 1, locked_at = NULL, updated_at = ? WHERE id = ?`,
            [now, id]
          )
        } else {
          const lockedAt = rows[0].locked_at ? new Date(rows[0].locked_at) : now
          await conn.execute(
            `UPDATE users SET is_active = 0, locked_at = ?, session_version = session_version + 1, updated_at = ? WHERE id = ?`,
            [lockedAt, now, id]
          )
          await conn.execute(
            `UPDATE user_approval_requests SET used_at = ? WHERE user_id = ? AND used_at IS NULL`,
            [now, id]
          )
        }
        return 'ok'
      }
    )

    if (outcome === 'not_found') {
      return errorResponse(404, 'Không tìm thấy người dùng')
    }
    if (outcome === 'last_admin') {
      return errorResponse(
        400,
        'Cannot deactivate the last active administrator.'
      )
    }
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleAdminSetUserStatus error:', err)
    return errorResponse(500, 'Không thể cập nhật trạng thái tài khoản')
  }
}

export async function handleAdminDeleteUser(
  acc: AuthenticatedAccount,
  targetId: string
): Promise<Response> {
  const id = targetId.trim()
  if (!isValidUUID(id)) {
    return errorResponse(400, 'ID người dùng không hợp lệ')
  }
  if (id === acc.user.id) {
    return errorResponse(400, 'Cannot delete yourself.')
  }

  try {
    const outcome = await withTransaction<'ok' | 'not_found' | 'last_admin'>(
      async (conn) => {
        const [rows] = await conn.execute<RowDataPacket[]>(
          `SELECT role, is_active FROM users WHERE id = ? FOR UPDATE`,
          [id]
        )
        if (!rows[0]) return 'not_found'

        if (
          String(rows[0].role) === 'admin' &&
          Number(rows[0].is_active) === 1
        ) {
          const [cnt] = await conn.execute<RowDataPacket[]>(
            `SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND is_active = 1`
          )
          if (Number(cnt[0]?.c ?? 0) <= 1) return 'last_admin'
        }

        await conn.execute(`DELETE FROM users WHERE id = ?`, [id])
        return 'ok'
      }
    )

    if (outcome === 'not_found') {
      return errorResponse(404, 'Không tìm thấy người dùng')
    }
    if (outcome === 'last_admin') {
      return errorResponse(400, 'Cannot remove the last active administrator.')
    }
    return jsonResponse({ success: true })
  } catch (err) {
    console.error('[GiaPha] handleAdminDeleteUser error:', err)
    return errorResponse(500, 'Không thể xóa người dùng')
  }
}
