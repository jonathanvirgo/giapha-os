import { createHmac, timingSafeEqual } from 'node:crypto'

import { isValidUUID } from './helpers'

export const GIAPHA_SUBSYSTEM = 'giapha'
const JWT_TTL_SECONDS = 30 * 24 * 60 * 60 // 30 days
const DEV_FALLBACK_SECRET =
  'giapha-os-dev-only-jwt-secret-change-in-production-32c'

export interface GiaphaJwtClaims {
  uid: string
  email: string
  role: string
  session_version: number
  subsystem: string
  sub: string
  iat: number
  exp: number
}

function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim()
  if (configured) return configured
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Missing JWT_SECRET environment variable (required in production)'
    )
  }
  return DEV_FALLBACK_SECRET
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url')
}

export function signGiaphaJwt(params: {
  userId: string
  email: string
  role: string
  sessionVersion: number
}): string {
  const secret = getJwtSecret()
  const nowSec = Math.floor(Date.now() / 1000)
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const claims: GiaphaJwtClaims = {
    uid: params.userId,
    email: params.email,
    role: params.role,
    session_version: params.sessionVersion,
    subsystem: GIAPHA_SUBSYSTEM,
    sub: params.userId,
    iat: nowSec,
    exp: nowSec + JWT_TTL_SECONDS
  }
  const payload = base64UrlEncode(JSON.stringify(claims))
  const signingInput = `${header}.${payload}`
  const signature = createHmac('sha256', secret)
    .update(signingInput, 'utf8')
    .digest('base64url')
  return `${signingInput}.${signature}`
}

export function verifyGiaphaJwt(token: string): GiaphaJwtClaims | null {
  if (!token || typeof token !== 'string') return null
  const parts = token.trim().split('.')
  if (parts.length !== 3) return null
  const [headerB64, payloadB64, sigB64] = parts
  if (!headerB64 || !payloadB64 || !sigB64) return null

  let secret: string
  try {
    secret = getJwtSecret()
  } catch {
    return null
  }

  try {
    const headerJson = JSON.parse(
      Buffer.from(headerB64, 'base64url').toString('utf8')
    ) as { alg?: unknown }
    if (headerJson.alg !== 'HS256') return null

    const expectedSig = createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`, 'utf8')
      .digest()
    const actualSig = Buffer.from(sigB64, 'base64url')
    if (
      actualSig.byteLength !== expectedSig.byteLength ||
      !timingSafeEqual(actualSig, expectedSig)
    ) {
      return null
    }

    const claims = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Partial<GiaphaJwtClaims>

    const nowSec = Math.floor(Date.now() / 1000)
    if (
      typeof claims.uid !== 'string' ||
      !isValidUUID(claims.uid) ||
      typeof claims.email !== 'string' ||
      typeof claims.role !== 'string' ||
      typeof claims.session_version !== 'number' ||
      claims.session_version < 1 ||
      claims.subsystem !== GIAPHA_SUBSYSTEM ||
      typeof claims.exp !== 'number' ||
      claims.exp <= nowSec
    ) {
      return null
    }

    return claims as GiaphaJwtClaims
  } catch {
    return null
  }
}
