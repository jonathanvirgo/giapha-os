import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { NextResponse } from 'next/server'

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

export const APPROVAL_TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/

export function isValidUUID(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim())
}

export function newUUID(): string {
  return randomUUID()
}

export function newOpaqueToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export function nowUTC(): Date {
  return new Date()
}

export function formatTime(
  value: Date | string | number | null | undefined
): string {
  if (value instanceof Date) {
    return value.toISOString()
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    const normalized = trimmed.includes('T')
      ? trimmed
      : `${trimmed.replace(' ', 'T')}Z`
    const parsed = new Date(normalized)
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString()
    }
  }
  if (typeof value === 'number') {
    return new Date(value).toISOString()
  }
  return new Date(0).toISOString()
}

export function formatNullTime(
  value: Date | string | null | undefined
): string | null {
  if (value === null || value === undefined || value === '') return null
  return formatTime(value)
}

export function formatDateOnly(
  value: Date | string | null | undefined
): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10)
    }
    const parsed = new Date(trimmed)
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10)
    }
    return null
  }
  if (!Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10)
  }
  return null
}

export function parseISOOrTimestamp(raw: string): Date | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const normalized =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed) &&
    !trimmed.endsWith('Z')
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed
  const d = new Date(normalized)
  if (Number.isNaN(d.getTime())) return null
  return d
}

export function parseDateOnly(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const slice = raw.trim().slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slice)) return null
  const [y, m, d] = slice.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    return null
  }
  return slice
}

export function trimToNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

export function toNullableInt(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : null
}

export function toNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return String(value)
}

export function boolToInt(value: unknown): number {
  return value ? 1 : 0
}

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>'"]/g,
    (ch) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
      })[ch] || ch
  )
}

export function giaphaAppUrl(requestOrigin?: string): string {
  for (const key of [
    'GIAPHA_APP_URL',
    'APP_URL',
    'VERCEL_PROJECT_PRODUCTION_URL',
    'VERCEL_URL'
  ]) {
    const raw = process.env[key]?.trim()
    if (!raw) continue
    const withProto =
      raw.startsWith('http://') || raw.startsWith('https://')
        ? raw
        : `https://${raw}`
    return withProto.replace(/\/+$/, '')
  }
  return requestOrigin ? requestOrigin.replace(/\/+$/, '') : ''
}

export function giaphaSiteName(): string {
  return (
    process.env.GIAPHA_SITE_NAME?.trim() ||
    process.env.SITE_NAME?.trim() ||
    'Gia Phả OS'
  )
}

export function detectImageType(
  data: Uint8Array
): { mimeType: string; ext: string } | null {
  if (data.byteLength < 12) return null
  // JPEG: FF D8 FF
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' }
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47 &&
    data[4] === 0x0d &&
    data[5] === 0x0a &&
    data[6] === 0x1a &&
    data[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' }
  }
  // GIF87a / GIF89a
  const gifSig = Buffer.from(data.subarray(0, 6)).toString('ascii')
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { mimeType: 'image/gif', ext: 'gif' }
  }
  // WebP: RIFF....WEBP
  const riff = Buffer.from(data.subarray(0, 4)).toString('ascii')
  const webp = Buffer.from(data.subarray(8, 12)).toString('ascii')
  if (riff === 'RIFF' && webp === 'WEBP') {
    return { mimeType: 'image/webp', ext: 'webp' }
  }
  return null
}

export function dedupeValidUUIDs(ids: unknown): string[] {
  if (!Array.isArray(ids)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of ids) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!isValidUUID(trimmed) || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

export function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: string; errno?: number; message?: string }
  if (e.code === 'ER_DUP_ENTRY' || e.errno === 1062) return true
  return typeof e.message === 'string' && /duplicate/i.test(e.message)
}

export function jsonResponse(payload: unknown, status = 200): Response {
  return NextResponse.json(payload, {
    status,
    headers: { 'Cache-Control': 'no-store' }
  })
}

export function errorResponse(
  status: number,
  message: string,
  extraHeaders?: Record<string, string>
): Response {
  return NextResponse.json(
    { success: false, error: message },
    {
      status,
      headers: { 'Cache-Control': 'no-store', ...extraHeaders }
    }
  )
}

export function errorCodeResponse(
  status: number,
  code: string,
  message: string,
  extraHeaders?: Record<string, string>
): Response {
  return NextResponse.json(
    { success: false, code, error: message },
    {
      status,
      headers: { 'Cache-Control': 'no-store', ...extraHeaders }
    }
  )
}
