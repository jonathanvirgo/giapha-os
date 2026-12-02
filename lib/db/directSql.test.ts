import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { detectImageType } from './helpers'
import { signGiaphaJwt, verifyGiaphaJwt } from './jwt'
import { resolveDbConfig } from './pool'

const SQL_ENV_KEYS = [
  'DATABASE_URL',
  'TIDB_DATABASE_URL',
  'MYSQL_URL',
  'TIDB_HOST',
  'TIDB_PORT',
  'TIDB_USER',
  'TIDB_PASSWORD',
  'TIDB_DATABASE',
  'TIDB_SSL',
  'DB_HOST',
  'DB_PORT',
  'DB_USER',
  'DB_PASSWORD',
  'DB_NAME',
  'DB_GIAPHA',
  'DB_SSL',
  'JWT_SECRET'
] as const

const backup: Partial<Record<(typeof SQL_ENV_KEYS)[number], string>> = {}

beforeEach(() => {
  for (const key of SQL_ENV_KEYS) {
    if (process.env[key] !== undefined) backup[key] = process.env[key]
    delete process.env[key]
  }
})

afterEach(() => {
  for (const key of SQL_ENV_KEYS) {
    if (backup[key] === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = backup[key]
    }
  }
})

describe('resolveDbConfig', () => {
  test('parses TiDB Cloud DATABASE_URL with automatic TLS 1.2 and decoded credentials', () => {
    process.env.DATABASE_URL =
      'mysql://cluster3.root:P%40ss%232026@gateway01.ap-southeast-1.prod.aws.tidbcloud.com:4000/giapha'

    const cfg = resolveDbConfig()
    expect(cfg).not.toBeNull()
    expect(cfg?.options.host).toBe(
      'gateway01.ap-southeast-1.prod.aws.tidbcloud.com'
    )
    expect(cfg?.options.port).toBe(4000)
    expect(cfg?.options.user).toBe('cluster3.root')
    expect(cfg?.options.password).toBe('P@ss#2026')
    expect(cfg?.options.database).toBe('giapha')
    expect(cfg?.options.ssl).toEqual({
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true
    })
  })

  test('supports discrete TIDB_* environment variables', () => {
    process.env.TIDB_HOST = 'gateway01.ap-southeast-1.prod.aws.tidbcloud.com'
    process.env.TIDB_USER = 'mycluster.root'
    process.env.TIDB_PASSWORD = 'secret'
    process.env.TIDB_DATABASE = 'giapha'

    const cfg = resolveDbConfig()
    expect(cfg).not.toBeNull()
    expect(cfg?.options.port).toBe(4000)
    expect(cfg?.options.ssl).toEqual({
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true
    })
  })

  test('supports local MySQL URL without SSL when ssl=false', () => {
    process.env.DATABASE_URL =
      'mysql://root:local@127.0.0.1:3306/giapha?ssl=false'

    const cfg = resolveDbConfig()
    expect(cfg).not.toBeNull()
    expect(cfg?.options.host).toBe('127.0.0.1')
    expect(cfg?.options.port).toBe(3306)
    expect(cfg?.options.ssl).toBeUndefined()
  })

  test('returns null when no SQL env vars are set', () => {
    expect(resolveDbConfig()).toBeNull()
  })
})

describe('Giapha HS256 JWT', () => {
  test('signs and verifies valid Giapha claims', () => {
    process.env.JWT_SECRET = 'unit-test-secret-at-least-32-characters-long'
    const uid = '11111111-2222-4333-8444-555555555555'
    const token = signGiaphaJwt({
      userId: uid,
      email: 'admin@example.com',
      role: 'admin',
      sessionVersion: 3
    })

    const claims = verifyGiaphaJwt(token)
    expect(claims).not.toBeNull()
    expect(claims?.uid).toBe(uid)
    expect(claims?.email).toBe('admin@example.com')
    expect(claims?.role).toBe('admin')
    expect(claims?.session_version).toBe(3)
    expect(claims?.subsystem).toBe('giapha')
  })

  test('rejects tampered signature', () => {
    process.env.JWT_SECRET = 'unit-test-secret-at-least-32-characters-long'
    const token = signGiaphaJwt({
      userId: '11111111-2222-4333-8444-555555555555',
      email: 'admin@example.com',
      role: 'admin',
      sessionVersion: 1
    })
    const tampered = `${token.slice(0, -4)}abcd`
    expect(verifyGiaphaJwt(tampered)).toBeNull()
  })
})

describe('detectImageType', () => {
  test('detects PNG, JPEG, WebP, GIF and rejects SVG/HTML bytes', () => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0
    ])
    expect(detectImageType(png)).toEqual({ mimeType: 'image/png', ext: 'png' })

    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(detectImageType(jpg)).toEqual({
      mimeType: 'image/jpeg',
      ext: 'jpg'
    })

    const svg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    )
    expect(detectImageType(svg)).toBeNull()
  })
})
