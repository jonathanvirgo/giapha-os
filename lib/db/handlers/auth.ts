import { createHash } from 'node:crypto'

import bcrypt from 'bcryptjs'
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { after } from 'next/server'

import { AUTH_COOKIE_NAME } from '@/lib/api/config'
import { forwardedClientIp, getPublicOrigin } from '@/lib/api/proxyHelpers'
import type { AuthUser } from '@/lib/api/types'
import type { Profile, UserRole } from '@/types'

import { isEmailConfigured, sendSystemEmail } from '../email'
import {
  APPROVAL_TOKEN_REGEX,
  boolToInt,
  errorCodeResponse,
  errorResponse,
  escapeHtml,
  formatNullTime,
  formatTime,
  giaphaAppUrl,
  giaphaSiteName,
  hashToken,
  isDuplicateKeyError,
  isValidUUID,
  jsonResponse,
  newOpaqueToken,
  newUUID,
  nowUTC
} from '../helpers'
import { signGiaphaJwt, verifyGiaphaJwt } from '../jwt'
import { execStatement, queryRows, withTransaction } from '../pool'

const MIN_PASSWORD_LENGTH = 8
const MAX_PASSWORD_BYTES = 72
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000 // 1 hour
const APPROVAL_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

export interface AuthenticatedAccount {
  user: AuthUser
  profile: Profile
  lockedAt: string | null
  sessionVersion: number
}

function scheduleBackground(task: () => Promise<void>): void {
  try {
    after(async () => {
      try {
        await task()
      } catch (err) {
        console.warn('[GiaPha] background notification warning:', err)
      }
    })
  } catch {
    void task().catch((err) => {
      console.warn('[GiaPha] background notification warning:', err)
    })
  }
}

export function extractBearerOrCookieToken(request: Request): string {
  const authHeader = request.headers.get('authorization') || ''
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const t = authHeader.slice(7).trim()
    if (t) return t
  }
  const cookieHeader = request.headers.get('cookie') || ''
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith(`${AUTH_COOKIE_NAME}=`)) {
      const raw = trimmed.slice(AUTH_COOKIE_NAME.length + 1)
      if (raw) return decodeURIComponent(raw)
    }
  }
  return ''
}

export async function authenticateRequest(
  request: Request
): Promise<
  | { ok: true; account: AuthenticatedAccount }
  | { ok: false; response: Response }
> {
  const token = extractBearerOrCookieToken(request)
  if (!token) {
    return { ok: false, response: errorResponse(401, 'Yêu cầu đăng nhập') }
  }

  const claims = verifyGiaphaJwt(token)
  if (!claims) {
    return {
      ok: false,
      response: errorResponse(
        401,
        'Phiên đăng nhập không hợp lệ hoặc đã hết hạn'
      )
    }
  }

  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT id, email, role, is_active, locked_at, session_version, created_at, updated_at
       FROM users WHERE id = ?`,
      [claims.uid]
    )
    const row = rows[0]
    if (!row) {
      return {
        ok: false,
        response: errorResponse(401, 'Tài khoản không còn tồn tại')
      }
    }

    const dbSessionVersion = Number(row.session_version)
    if (dbSessionVersion !== claims.session_version) {
      return {
        ok: false,
        response: errorResponse(
          401,
          'Phiên đăng nhập đã bị thu hồi; vui lòng đăng nhập lại'
        )
      }
    }

    const lockedAt = formatNullTime(row.locked_at)
    const profile: Profile = {
      id: String(row.id),
      role: String(row.role) as UserRole,
      is_active: Number(row.is_active) === 1,
      created_at: formatTime(row.created_at),
      updated_at: formatTime(row.updated_at)
    }

    return {
      ok: true,
      account: {
        user: { id: String(row.id), email: String(row.email) },
        profile,
        lockedAt,
        sessionVersion: dbSessionVersion
      }
    }
  } catch (err) {
    console.error('[GiaPha] authenticateRequest DB error:', err)
    return {
      ok: false,
      response: errorResponse(503, 'Dịch vụ cơ sở dữ liệu chưa sẵn sàng')
    }
  }
}

export function checkActiveGuard(acc: AuthenticatedAccount): Response | null {
  if (!acc.profile.is_active) {
    return errorCodeResponse(
      403,
      'ACCOUNT_PENDING',
      'Tài khoản chưa được kích hoạt'
    )
  }
  return null
}

export function checkEditorGuard(acc: AuthenticatedAccount): Response | null {
  if (
    !acc.profile.is_active ||
    (acc.profile.role !== 'admin' && acc.profile.role !== 'editor')
  ) {
    return errorResponse(403, 'Bạn không có quyền chỉnh sửa')
  }
  return null
}

export function checkAdminGuard(acc: AuthenticatedAccount): Response | null {
  if (!acc.profile.is_active || acc.profile.role !== 'admin') {
    return errorResponse(403, 'Access denied.')
  }
  return null
}

export async function checkAuthRateLimit(
  request: Request,
  action: string
): Promise<Response | null> {
  try {
    const ip = forwardedClientIp(request) || 'unknown'
    const key = createHash('sha256')
      .update(`${action}:${ip}`, 'utf8')
      .digest('hex')

    await execStatement(
      `INSERT INTO auth_attempts (client_key, bucket, attempts)
       VALUES (?, FLOOR(UNIX_TIMESTAMP()/300), 1)
       ON DUPLICATE KEY UPDATE
         attempts = IF(bucket = VALUES(bucket), attempts + 1, 1),
         bucket = VALUES(bucket)`,
      [key]
    )
    const rows = await queryRows<RowDataPacket>(
      `SELECT attempts FROM auth_attempts WHERE client_key = ?`,
      [key]
    )
    void execStatement(
      `DELETE FROM auth_attempts WHERE bucket < FLOOR(UNIX_TIMESTAMP()/300) - 12 LIMIT 100`
    ).catch(() => {})

    const attempts = Number(rows[0]?.attempts ?? 1)
    const limit = action === 'forgot-password' ? 5 : 25
    if (attempts > limit) {
      return errorCodeResponse(
        429,
        'RATE_LIMITED',
        'Quá nhiều yêu cầu xác thực; vui lòng thử lại sau ít phút',
        { 'Retry-After': '300' }
      )
    }
  } catch {
    // Do not block auth if rate-limit table check transiently fails.
  }
  return null
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : ''
}

function isValidEmail(email: string): boolean {
  if (email.length < 3 || email.length > 254) return false
  const at = email.indexOf('@')
  return at >= 1 && at < email.length - 2 && email.slice(at + 1).includes('.')
}

function passwordByteLength(password: string): number {
  return Buffer.byteLength(password, 'utf8')
}

async function getAdminNotificationEmails(): Promise<string[]> {
  const configured = process.env.ADMIN_NOTIFICATION_EMAIL?.trim()
  if (configured) {
    const list = configured
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (list.length > 0) return list
  }
  const rows = await queryRows<RowDataPacket>(
    `SELECT email FROM users WHERE role = 'admin' AND is_active = 1`
  )
  return rows.map((r) => String(r.email ?? '').trim()).filter(Boolean)
}

export async function sendPendingApprovalNotification(
  userId: string,
  email: string,
  requestOrigin?: string
): Promise<boolean> {
  if (!isEmailConfigured()) return false
  const appUrl = giaphaAppUrl(requestOrigin)
  if (!appUrl) return false

  const userRows = await queryRows<RowDataPacket>(
    `SELECT is_active, locked_at FROM users WHERE id = ?`,
    [userId]
  )
  const u = userRows[0]
  if (!u || Number(u.is_active) === 1 || u.locked_at) return false

  const adminEmails = await getAdminNotificationEmails()
  if (adminEmails.length === 0) return false

  const existingRows = await queryRows<RowDataPacket>(
    `SELECT used_at, expires_at FROM user_approval_requests WHERE user_id = ?`,
    [userId]
  )
  const existing = existingRows[0]
  if (existing && !existing.used_at) {
    const exp = new Date(existing.expires_at)
    if (exp.getTime() > Date.now()) return false
  }

  const rawToken = newOpaqueToken()
  const tokenHash = hashToken(rawToken)
  const reqId = newUUID()
  const now = nowUTC()
  const expiresAt = new Date(now.getTime() + APPROVAL_TOKEN_TTL_MS)

  await execStatement(
    `INSERT INTO user_approval_requests (id, user_id, email, token_hash, expires_at, notified_at, used_at, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)
     ON DUPLICATE KEY UPDATE
       email = VALUES(email),
       token_hash = VALUES(token_hash),
       expires_at = VALUES(expires_at),
       notified_at = NULL,
       used_at = NULL`,
    [reqId, userId, email, tokenHash, expiresAt, now]
  )

  const approveUrl = `${appUrl}/api/admin/approve/${rawToken}`
  const siteName = giaphaSiteName()
  const subject = `[${siteName}] Tài khoản mới chờ duyệt: ${email}`
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#292524;max-width:640px">
    <h2 style="color:#b45309">Tài khoản mới cần phê duyệt</h2>
    <p>Có thành viên mới đăng ký tài khoản trên <strong>${escapeHtml(siteName)}</strong> và đang chờ bạn duyệt:</p>
    <p><strong>${escapeHtml(email)}</strong></p>
    <p><a href="${escapeHtml(approveUrl)}" style="display:inline-block;background:#d97706;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Duyệt tài khoản</a></p>
    <p style="color:#78716c;font-size:13px">Liên kết phê duyệt này chỉ dùng một lần và có hiệu lực trong 7 ngày.</p>
  </div>`
  const text = `Tài khoản mới ${email} đang chờ duyệt. Mở liên kết để duyệt: ${approveUrl}`

  try {
    await sendSystemEmail({ to: adminEmails, subject, html, text })
  } catch (err) {
    await execStatement(
      `DELETE FROM user_approval_requests WHERE user_id = ? AND token_hash = ?`,
      [userId, tokenHash]
    ).catch(() => {})
    throw err
  }

  await execStatement(
    `UPDATE user_approval_requests SET notified_at = ? WHERE user_id = ? AND token_hash = ?`,
    [nowUTC(), userId, tokenHash]
  ).catch(() => {})

  return true
}

export async function handleRegister(request: Request): Promise<Response> {
  const rateLimited = await checkAuthRateLimit(request, 'register')
  if (rateLimited) return rateLimited

  let body: { email?: unknown; password?: unknown }
  try {
    body = (await request.json()) as { email?: unknown; password?: unknown }
  } catch {
    return errorResponse(400, 'Dữ liệu đăng ký không hợp lệ')
  }

  const email = normalizeEmail(body.email)
  const password = typeof body.password === 'string' ? body.password : ''

  if (!isValidEmail(email)) {
    return errorCodeResponse(400, 'INVALID_EMAIL', 'Email không hợp lệ')
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return errorCodeResponse(
      400,
      'WEAK_PASSWORD',
      'Mật khẩu phải có ít nhất 8 ký tự'
    )
  }
  if (passwordByteLength(password) > MAX_PASSWORD_BYTES) {
    return errorCodeResponse(
      400,
      'WEAK_PASSWORD',
      'Mật khẩu không được vượt quá 72 ký tự'
    )
  }

  const passwordHash = await bcrypt.hash(password, 10)
  const userId = newUUID()
  const now = nowUTC()

  let role: UserRole = 'member'
  let isActive = false

  try {
    const outcome = await withTransaction<
      | { conflict: true }
      | { conflict: false; role: UserRole; isActive: boolean }
    >(async (conn) => {
      const [dupRows] = await conn.execute<RowDataPacket[]>(
        `SELECT id FROM users WHERE email = ? LIMIT 1 FOR UPDATE`,
        [email]
      )
      if (dupRows.length > 0) {
        return { conflict: true }
      }

      const [existingAny] = await conn.execute<RowDataPacket[]>(
        `SELECT id FROM users LIMIT 1 FOR UPDATE`
      )
      const isFirst = existingAny.length === 0
      let nextRole: UserRole = isFirst ? 'admin' : 'member'
      let nextActive = isFirst
      const verifiedAt = isFirst ? now : null

      await conn.execute(
        `INSERT INTO users (id, email, password_hash, role, is_active, email_verified_at, session_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          userId,
          email,
          passwordHash,
          nextRole,
          boolToInt(nextActive),
          verifiedAt,
          now,
          now
        ]
      )

      // Guard against concurrent first-user signups on distributed TiDB without GET_LOCK.
      if (isFirst) {
        const [admins] = await conn.execute<RowDataPacket[]>(
          `SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC, id ASC FOR UPDATE`
        )
        if (admins.length > 1 && String(admins[0].id) !== userId) {
          nextRole = 'member'
          nextActive = false
          await conn.execute(
            `UPDATE users SET role = 'member', is_active = 0, email_verified_at = NULL WHERE id = ?`,
            [userId]
          )
        }
      }

      return { conflict: false, role: nextRole, isActive: nextActive }
    })

    if (outcome.conflict) {
      return errorCodeResponse(
        409,
        'USER_ALREADY_EXISTS',
        'Email này đã được đăng ký'
      )
    }
    role = outcome.role
    isActive = outcome.isActive
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      return errorCodeResponse(
        409,
        'USER_ALREADY_EXISTS',
        'Email này đã được đăng ký'
      )
    }
    console.error('[GiaPha] handleRegister error:', err)
    return errorResponse(500, 'Không thể tạo tài khoản')
  }

  let token: string
  try {
    token = signGiaphaJwt({ userId, email, role, sessionVersion: 1 })
  } catch (err) {
    console.error('[GiaPha] JWT sign error:', err)
    return errorResponse(
      500,
      'Không thể tạo phiên đăng nhập (kiểm tra JWT_SECRET)'
    )
  }

  if (!isActive) {
    const origin = getPublicOrigin(request)
    scheduleBackground(async () => {
      await sendPendingApprovalNotification(userId, email, origin)
    })
  }

  return jsonResponse(
    {
      success: true,
      token,
      user: { id: userId, email },
      profile: {
        id: userId,
        role,
        is_active: isActive,
        created_at: formatTime(now),
        updated_at: formatTime(now)
      }
    },
    201
  )
}

export async function handleLogin(request: Request): Promise<Response> {
  const rateLimited = await checkAuthRateLimit(request, 'login')
  if (rateLimited) return rateLimited

  let body: { email?: unknown; password?: unknown }
  try {
    body = (await request.json()) as { email?: unknown; password?: unknown }
  } catch {
    return errorResponse(400, 'Dữ liệu đăng nhập không hợp lệ')
  }

  const email = normalizeEmail(body.email)
  const password = typeof body.password === 'string' ? body.password : ''

  if (!email || !password) {
    return errorCodeResponse(
      400,
      'INVALID_CREDENTIALS',
      'Vui lòng nhập email và mật khẩu'
    )
  }
  if (passwordByteLength(password) > MAX_PASSWORD_BYTES) {
    return errorCodeResponse(
      401,
      'INVALID_CREDENTIALS',
      'Email hoặc mật khẩu không đúng'
    )
  }

  let row: RowDataPacket | undefined
  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT id, email, password_hash, role, is_active, locked_at, session_version, created_at, updated_at
       FROM users WHERE email = ?`,
      [email]
    )
    row = rows[0]
  } catch (err) {
    console.error('[GiaPha] handleLogin DB error:', err)
    return errorResponse(503, 'Không thể kết nối cơ sở dữ liệu')
  }

  if (!row) {
    return errorCodeResponse(
      401,
      'INVALID_CREDENTIALS',
      'Email hoặc mật khẩu không đúng'
    )
  }

  const valid = await bcrypt.compare(password, String(row.password_hash))
  if (!valid) {
    return errorCodeResponse(
      401,
      'INVALID_CREDENTIALS',
      'Email hoặc mật khẩu không đúng'
    )
  }

  const userId = String(row.id)
  const dbEmail = String(row.email)
  const role = String(row.role) as UserRole
  const isActive = Number(row.is_active) === 1
  const sessionVersion = Number(row.session_version)
  const lockedAt = formatNullTime(row.locked_at)

  let token: string
  try {
    token = signGiaphaJwt({ userId, email: dbEmail, role, sessionVersion })
  } catch (err) {
    console.error('[GiaPha] JWT sign error:', err)
    return errorResponse(
      500,
      'Không thể tạo phiên đăng nhập (kiểm tra JWT_SECRET)'
    )
  }

  if (!isActive && role === 'member' && !lockedAt) {
    const origin = getPublicOrigin(request)
    scheduleBackground(async () => {
      await sendPendingApprovalNotification(userId, dbEmail, origin)
    })
  }

  return jsonResponse({
    success: true,
    token,
    user: { id: userId, email: dbEmail },
    profile: {
      id: userId,
      role,
      is_active: isActive,
      ...(lockedAt ? { locked_at: lockedAt } : {}),
      created_at: formatTime(row.created_at),
      updated_at: formatTime(row.updated_at)
    }
  })
}

export async function handleLogout(
  request: Request,
  acc: AuthenticatedAccount
): Promise<Response> {
  const url = new URL(request.url)
  if (url.searchParams.get('all') === 'true') {
    await execStatement(
      `UPDATE users SET session_version = session_version + 1 WHERE id = ?`,
      [acc.user.id]
    ).catch(() => {})
  }
  return jsonResponse({ success: true })
}

export function handleGetMe(acc: AuthenticatedAccount): Response {
  return jsonResponse({
    success: true,
    user: acc.user,
    profile: acc.profile
  })
}

export async function handleNotifyPending(
  request: Request,
  acc: AuthenticatedAccount
): Promise<Response> {
  if (acc.profile.is_active || acc.profile.role !== 'member' || acc.lockedAt) {
    return jsonResponse({ success: true, sent: false, reason: 'not_pending' })
  }
  try {
    const sent = await sendPendingApprovalNotification(
      acc.user.id,
      acc.user.email,
      getPublicOrigin(request)
    )
    return jsonResponse({ success: true, sent })
  } catch (err) {
    console.warn('[GiaPha] notifyPending failed:', err)
    return jsonResponse({ success: true, sent: false })
  }
}

export async function handleForgotPassword(
  request: Request
): Promise<Response> {
  const rateLimited = await checkAuthRateLimit(request, 'forgot-password')
  if (rateLimited) return rateLimited

  let body: { email?: unknown }
  try {
    body = (await request.json()) as { email?: unknown }
  } catch {
    return errorResponse(400, 'Dữ liệu không hợp lệ')
  }

  const email = normalizeEmail(body.email)
  if (!isValidEmail(email)) {
    return errorResponse(400, 'Email không hợp lệ')
  }

  let userId: string | null = null
  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT id FROM users WHERE email = ?`,
      [email]
    )
    userId = rows[0] ? String(rows[0].id) : null
  } catch {
    return errorResponse(500, 'Lỗi hệ thống')
  }

  if (!userId) {
    return jsonResponse({ success: true })
  }

  if (!isEmailConfigured()) {
    return errorResponse(
      503,
      'Dịch vụ gửi email chưa được cấu hình (RESEND_API_KEY)'
    )
  }

  const rawToken = newOpaqueToken()
  const now = nowUTC()
  const expiresAt = new Date(now.getTime() + RESET_TOKEN_TTL_MS)

  try {
    await execStatement(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [newUUID(), userId, hashToken(rawToken), expiresAt, now]
    )
    void execStatement(
      `DELETE FROM password_reset_tokens WHERE expires_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY) LIMIT 100`
    ).catch(() => {})
  } catch {
    return errorResponse(500, 'Không thể tạo liên kết khôi phục mật khẩu')
  }

  const appUrl = giaphaAppUrl(getPublicOrigin(request))
  const resetUrl = `${appUrl}/auth/reset-password?token=${rawToken}`
  const siteName = giaphaSiteName()
  const subject = `[${siteName}] Khôi phục mật khẩu`
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#292524;max-width:600px">
    <h2 style="color:#b45309">Đặt lại mật khẩu - ${escapeHtml(siteName)}</h2>
    <p>Bạn đã yêu cầu đặt lại mật khẩu cho tài khoản <strong>${escapeHtml(email)}</strong>.</p>
    <p><a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#d97706;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Đặt lại mật khẩu</a></p>
    <p style="color:#78716c;font-size:13px">Liên kết có hiệu lực trong 1 giờ. Nếu bạn không yêu cầu thao tác này, vui lòng bỏ qua email này.</p>
  </div>`
  const text = `Đặt lại mật khẩu cho ${email} tại: ${resetUrl} (có hiệu lực 1 giờ)`

  try {
    await sendSystemEmail({ to: [email], subject, html, text })
  } catch (err) {
    console.error('[GiaPha] failed sending reset email:', err)
    return errorResponse(503, 'Không thể gửi email khôi phục mật khẩu')
  }

  return jsonResponse({ success: true })
}

export async function handleResetPassword(request: Request): Promise<Response> {
  const rateLimited = await checkAuthRateLimit(request, 'reset-password')
  if (rateLimited) return rateLimited

  let body: { token?: unknown; password?: unknown }
  try {
    body = (await request.json()) as { token?: unknown; password?: unknown }
  } catch {
    return errorResponse(400, 'Dữ liệu không hợp lệ')
  }

  const password = typeof body.password === 'string' ? body.password : ''
  if (password.length < MIN_PASSWORD_LENGTH) {
    return errorCodeResponse(
      400,
      'WEAK_PASSWORD',
      'Mật khẩu phải có ít nhất 8 ký tự'
    )
  }
  if (passwordByteLength(password) > MAX_PASSWORD_BYTES) {
    return errorCodeResponse(
      400,
      'WEAK_PASSWORD',
      'Mật khẩu không được vượt quá 72 ký tự'
    )
  }

  const passwordHash = await bcrypt.hash(password, 10)
  const resetToken = typeof body.token === 'string' ? body.token.trim() : ''

  if (resetToken) {
    try {
      const outcome = await withTransaction<
        | { ok: false }
        | {
            ok: true
            userId: string
            email: string
            role: UserRole
            isActive: boolean
            sessionVersion: number
            createdAt: string
            updatedAt: string
          }
      >(async (conn) => {
        const [tRows] = await conn.execute<RowDataPacket[]>(
          `SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ? FOR UPDATE`,
          [hashToken(resetToken)]
        )
        const t = tRows[0]
        if (!t || t.used_at || new Date(t.expires_at).getTime() <= Date.now()) {
          return { ok: false }
        }

        const now = nowUTC()
        const userId = String(t.user_id)
        await conn.execute(
          `UPDATE users SET password_hash = ?, session_version = session_version + 1, updated_at = ? WHERE id = ?`,
          [passwordHash, now, userId]
        )
        await conn.execute(
          `UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`,
          [now, String(t.id)]
        )

        const [uRows] = await conn.execute<RowDataPacket[]>(
          `SELECT email, role, is_active, session_version, created_at, updated_at FROM users WHERE id = ?`,
          [userId]
        )
        const u = uRows[0]
        if (!u) return { ok: false }

        return {
          ok: true,
          userId,
          email: String(u.email),
          role: String(u.role) as UserRole,
          isActive: Number(u.is_active) === 1,
          sessionVersion: Number(u.session_version),
          createdAt: formatTime(u.created_at),
          updatedAt: formatTime(u.updated_at)
        }
      })

      if (!outcome.ok) {
        return errorCodeResponse(
          400,
          'INVALID_TOKEN',
          'Liên kết khôi phục không hợp lệ hoặc đã hết hạn'
        )
      }

      const jwtToken = signGiaphaJwt({
        userId: outcome.userId,
        email: outcome.email,
        role: outcome.role,
        sessionVersion: outcome.sessionVersion
      })

      return jsonResponse({
        success: true,
        token: jwtToken,
        user: { id: outcome.userId, email: outcome.email },
        profile: {
          id: outcome.userId,
          role: outcome.role,
          is_active: outcome.isActive,
          created_at: outcome.createdAt,
          updated_at: outcome.updatedAt
        }
      })
    } catch (err) {
      console.error('[GiaPha] resetPassword token error:', err)
      return errorResponse(500, 'Không thể đặt lại mật khẩu')
    }
  }

  // Mode 2: Authenticated user changing their own password
  const bearer = extractBearerOrCookieToken(request)
  if (!bearer) {
    return errorCodeResponse(
      401,
      'INVALID_TOKEN',
      'Thiếu mã khôi phục hoặc phiên đăng nhập'
    )
  }
  const claims = verifyGiaphaJwt(bearer)
  if (!claims || !isValidUUID(claims.uid)) {
    return errorResponse(401, 'Phiên đăng nhập không hợp lệ')
  }

  try {
    const now = nowUTC()
    const res: ResultSetHeader = await execStatement(
      `UPDATE users SET password_hash = ?, session_version = session_version + 1, updated_at = ?
       WHERE id = ? AND session_version = ?`,
      [passwordHash, now, claims.uid, claims.session_version]
    )
    if (res.affectedRows === 0) {
      return errorResponse(401, 'Phiên đăng nhập đã hết hạn')
    }

    const newToken = signGiaphaJwt({
      userId: claims.uid,
      email: claims.email,
      role: claims.role,
      sessionVersion: claims.session_version + 1
    })
    return jsonResponse({ success: true, token: newToken })
  } catch (err) {
    console.error('[GiaPha] changePassword error:', err)
    return errorResponse(500, 'Không thể cập nhật mật khẩu')
  }
}

export async function handleGetApproval(token: string): Promise<Response> {
  const clean = token.trim()
  if (!APPROVAL_TOKEN_REGEX.test(clean)) {
    return jsonResponse({ status: 'invalid' })
  }

  try {
    const rows = await queryRows<RowDataPacket>(
      `SELECT user_id, email, expires_at, used_at FROM user_approval_requests WHERE token_hash = ?`,
      [hashToken(clean)]
    )
    const row = rows[0]
    if (!row) {
      return jsonResponse({ status: 'invalid' })
    }

    const email = String(row.email)
    if (row.used_at) {
      const uRows = await queryRows<RowDataPacket>(
        `SELECT is_active FROM users WHERE id = ?`,
        [String(row.user_id)]
      )
      if (uRows[0] && Number(uRows[0].is_active) === 0) {
        return jsonResponse({ status: 'revoked', email })
      }
      return jsonResponse({ status: 'processed', email })
    }

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ status: 'expired', email })
    }

    return jsonResponse({ status: 'pending', email })
  } catch (err) {
    console.error('[GiaPha] handleGetApproval error:', err)
    return errorResponse(500, 'Lỗi kiểm tra liên kết duyệt')
  }
}

export async function handlePostApproval(token: string): Promise<Response> {
  const clean = token.trim()
  if (!APPROVAL_TOKEN_REGEX.test(clean)) {
    return jsonResponse({ status: 'invalid' })
  }

  const tokenHash = hashToken(clean)
  try {
    const result = await withTransaction<{
      status: string
      email?: string
    }>(async (conn) => {
      const [reqLookup] = await conn.execute<RowDataPacket[]>(
        `SELECT id, user_id FROM user_approval_requests WHERE token_hash = ?`,
        [tokenHash]
      )
      if (!reqLookup[0]) return { status: 'invalid' }

      const reqId = String(reqLookup[0].id)
      const userId = String(reqLookup[0].user_id)

      // Lock user row first, then request row (matching setUserStatus lock order).
      const [uRows] = await conn.execute<RowDataPacket[]>(
        `SELECT is_active, locked_at FROM users WHERE id = ? FOR UPDATE`,
        [userId]
      )
      const userRow = uRows[0]

      const [rRows] = await conn.execute<RowDataPacket[]>(
        `SELECT token_hash, email, expires_at, used_at FROM user_approval_requests WHERE id = ? FOR UPDATE`,
        [reqId]
      )
      const reqRow = rRows[0]
      if (!reqRow || String(reqRow.token_hash) !== tokenHash) {
        return { status: 'invalid' }
      }

      const email = String(reqRow.email)
      if (reqRow.used_at) {
        if (userRow && Number(userRow.is_active) === 0) {
          return { status: 'revoked', email }
        }
        return { status: 'processed', email }
      }

      if (new Date(reqRow.expires_at).getTime() <= Date.now()) {
        return { status: 'expired', email }
      }

      if (!userRow) {
        return { status: 'not_found', email }
      }

      const now = nowUTC()
      if (userRow.locked_at) {
        await conn.execute(
          `UPDATE user_approval_requests SET used_at = ? WHERE id = ?`,
          [now, reqId]
        )
        return { status: 'revoked', email }
      }

      await conn.execute(
        `UPDATE users SET is_active = 1, updated_at = ? WHERE id = ? AND is_active = 0`,
        [now, userId]
      )
      await conn.execute(
        `UPDATE user_approval_requests SET used_at = ? WHERE id = ?`,
        [now, reqId]
      )
      return { status: 'approved', email }
    })

    return jsonResponse(result)
  } catch (err) {
    console.error('[GiaPha] handlePostApproval error:', err)
    return errorResponse(500, 'Lỗi xử lý phê duyệt tài khoản')
  }
}
