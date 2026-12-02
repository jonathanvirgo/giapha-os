import mysql, {
  type Pool,
  type PoolConnection,
  type PoolOptions,
  type ResultSetHeader,
  type RowDataPacket
} from 'mysql2/promise'

export interface ResolvedDbConfig {
  signature: string
  options: PoolOptions
}

const REQUIRED_TABLES = [
  'users',
  'user_approval_requests',
  'password_reset_tokens',
  'auth_attempts',
  'persons',
  'person_details_private',
  'relationships',
  'custom_events',
  'family_settings',
  'gallery_items',
  'gallery_item_persons'
] as const

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id CHAR(36) NOT NULL PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('admin','editor','member') NOT NULL DEFAULT 'member',
    is_active TINYINT(1) NOT NULL DEFAULT 0,
    locked_at DATETIME(3) NULL,
    email_verified_at DATETIME(3) NULL,
    session_version BIGINT NOT NULL DEFAULT 1,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uq_users_email (email),
    INDEX idx_users_role (role),
    INDEX idx_users_is_active (is_active)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS user_approval_requests (
    id CHAR(36) NOT NULL PRIMARY KEY,
    user_id CHAR(36) NOT NULL,
    email VARCHAR(255) NOT NULL,
    token_hash CHAR(64) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    notified_at DATETIME(3) NULL,
    used_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uq_approval_user_id (user_id),
    UNIQUE KEY uq_approval_token_hash (token_hash),
    INDEX idx_approval_expires_at (expires_at),
    CONSTRAINT fk_approval_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id CHAR(36) NOT NULL PRIMARY KEY,
    user_id CHAR(36) NOT NULL,
    token_hash CHAR(64) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    used_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uq_reset_token_hash (token_hash),
    INDEX idx_reset_user_id (user_id),
    INDEX idx_reset_expires_at (expires_at),
    CONSTRAINT fk_reset_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS auth_attempts (
    client_key CHAR(64) NOT NULL PRIMARY KEY,
    bucket BIGINT NOT NULL,
    attempts INT NOT NULL DEFAULT 1,
    INDEX idx_auth_attempts_bucket (bucket)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS persons (
    id CHAR(36) NOT NULL PRIMARY KEY,
    full_name VARCHAR(255) NOT NULL,
    gender ENUM('male','female','other') NOT NULL,
    birth_year INT NULL,
    birth_month INT NULL,
    birth_day INT NULL,
    death_year INT NULL,
    death_month INT NULL,
    death_day INT NULL,
    death_lunar_year INT NULL,
    death_lunar_month INT NULL,
    death_lunar_day INT NULL,
    is_deceased TINYINT(1) NOT NULL DEFAULT 0,
    is_in_law TINYINT(1) NOT NULL DEFAULT 0,
    birth_order INT NULL,
    generation INT NULL,
    other_names TEXT NULL,
    avatar_url VARCHAR(1024) NULL,
    note TEXT NULL,
    burial_place VARCHAR(512) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX idx_persons_full_name (full_name),
    INDEX idx_persons_generation (generation),
    INDEX idx_persons_gender (gender),
    INDEX idx_persons_is_deceased (is_deceased),
    INDEX idx_persons_birth_year (birth_year)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS person_details_private (
    person_id CHAR(36) NOT NULL PRIMARY KEY,
    phone_number VARCHAR(100) NULL,
    occupation VARCHAR(255) NULL,
    current_residence TEXT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_private_person FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS relationships (
    id CHAR(36) NOT NULL PRIMARY KEY,
    type ENUM('marriage','biological_child','adopted_child') NOT NULL,
    person_a CHAR(36) NOT NULL,
    person_b CHAR(36) NOT NULL,
    note TEXT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY uq_relationship_pair_type (person_a, person_b, type),
    INDEX idx_relationships_person_a (person_a),
    INDEX idx_relationships_person_b (person_b),
    INDEX idx_relationships_type (type),
    CONSTRAINT fk_rel_person_a FOREIGN KEY (person_a) REFERENCES persons(id) ON DELETE CASCADE,
    CONSTRAINT fk_rel_person_b FOREIGN KEY (person_b) REFERENCES persons(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS custom_events (
    id CHAR(36) NOT NULL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    content TEXT NULL,
    event_date DATE NOT NULL,
    location VARCHAR(512) NULL,
    recurrence ENUM('none','yearly_solar','yearly_lunar') NOT NULL DEFAULT 'none',
    created_by CHAR(36) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX idx_custom_events_date (event_date),
    INDEX idx_custom_events_created_by (created_by),
    CONSTRAINT fk_events_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS family_settings (
    id CHAR(36) NOT NULL PRIMARY KEY,
    default_root_id CHAR(36) NULL,
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX idx_family_settings_default_root (default_root_id),
    CONSTRAINT fk_settings_root FOREIGN KEY (default_root_id) REFERENCES persons(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS gallery_items (
    id CHAR(36) NOT NULL PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    description TEXT NULL,
    image_url VARCHAR(1024) NOT NULL,
    event_date DATE NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_by CHAR(36) NULL,
    INDEX idx_gallery_event_date (event_date),
    INDEX idx_gallery_created_at (created_at),
    INDEX idx_gallery_event_created (event_date, created_at),
    CONSTRAINT fk_gallery_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS gallery_item_persons (
    gallery_item_id CHAR(36) NOT NULL,
    person_id CHAR(36) NOT NULL,
    PRIMARY KEY (gallery_item_id, person_id),
    INDEX idx_gallery_item_persons_person_id (person_id),
    CONSTRAINT fk_gip_item FOREIGN KEY (gallery_item_id) REFERENCES gallery_items(id) ON DELETE CASCADE,
    CONSTRAINT fk_gip_person FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
]

function resolveSslOption(
  host: string,
  explicitSsl?: string | null
): PoolOptions['ssl'] {
  const raw = explicitSsl?.trim()
  if (raw) {
    const lower = raw.toLowerCase()
    if (lower === 'false' || lower === '0' || lower === 'disable') {
      return undefined
    }
    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw) as { rejectUnauthorized?: boolean }
        return {
          minVersion: 'TLSv1.2',
          rejectUnauthorized: parsed.rejectUnauthorized !== false
        }
      } catch {
        return { minVersion: 'TLSv1.2', rejectUnauthorized: true }
      }
    }
    return { minVersion: 'TLSv1.2', rejectUnauthorized: true }
  }

  if (host.toLowerCase().endsWith('.tidbcloud.com')) {
    return { minVersion: 'TLSv1.2', rejectUnauthorized: true }
  }
  return undefined
}

export function resolveDbConfig(): ResolvedDbConfig | null {
  const rawUrl = (
    process.env.TIDB_DATABASE_URL ||
    process.env.DATABASE_URL ||
    process.env.MYSQL_URL ||
    ''
  ).trim()

  const poolLimit = Math.max(
    1,
    Math.min(20, Number(process.env.DB_POOL_LIMIT) || 5)
  )

  if (rawUrl) {
    const normalized = rawUrl.replace(/^tidb:\/\//i, 'mysql://')
    let parsed: URL
    try {
      parsed = new URL(normalized)
    } catch {
      return null
    }
    if (parsed.protocol !== 'mysql:') return null

    const host = parsed.hostname
    const isTiDB = host.toLowerCase().endsWith('.tidbcloud.com')
    const port = parsed.port ? Number(parsed.port) : isTiDB ? 4000 : 3306
    const user = decodeURIComponent(parsed.username)
    const password = decodeURIComponent(parsed.password)
    const database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
    if (!host || !user || !database) return null

    const sslParam =
      parsed.searchParams.get('ssl') ||
      parsed.searchParams.get('sslaccept') ||
      parsed.searchParams.get('tls') ||
      process.env.TIDB_SSL ||
      process.env.DB_SSL
    const ssl = resolveSslOption(host, sslParam)

    return {
      signature: `url:${host}:${port}:${user}:${database}:${Boolean(ssl)}:${poolLimit}`,
      options: {
        host,
        port,
        user,
        password,
        database,
        ssl,
        charset: 'utf8mb4',
        timezone: 'Z',
        dateStrings: ['DATE'],
        connectionLimit: poolLimit,
        maxIdle: Math.min(2, poolLimit),
        idleTimeout: 30_000,
        connectTimeout: 10_000,
        enableKeepAlive: true,
        keepAliveInitialDelay: 10_000,
        waitForConnections: true,
        queueLimit: 0
      }
    }
  }

  const host = (process.env.TIDB_HOST || process.env.DB_HOST || '').trim()
  const user = (process.env.TIDB_USER || process.env.DB_USER || '').trim()
  const password = process.env.TIDB_PASSWORD ?? process.env.DB_PASSWORD ?? ''
  const database = (
    process.env.TIDB_DATABASE ||
    process.env.DB_GIAPHA ||
    process.env.DB_NAME ||
    ''
  ).trim()

  if (!host || !user || !database) return null

  const isTiDB = host.toLowerCase().endsWith('.tidbcloud.com')
  const portRaw = (process.env.TIDB_PORT || process.env.DB_PORT || '').trim()
  const port = portRaw ? Number(portRaw) : isTiDB ? 4000 : 3306
  const ssl = resolveSslOption(
    host,
    process.env.TIDB_SSL ?? process.env.DB_SSL ?? null
  )

  return {
    signature: `env:${host}:${port}:${user}:${database}:${Boolean(ssl)}:${poolLimit}`,
    options: {
      host,
      port,
      user,
      password,
      database,
      ssl,
      charset: 'utf8mb4',
      timezone: 'Z',
      dateStrings: ['DATE'],
      connectionLimit: poolLimit,
      maxIdle: Math.min(2, poolLimit),
      idleTimeout: 30_000,
      connectTimeout: 10_000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10_000,
      waitForConnections: true,
      queueLimit: 0
    }
  }
}

export function isDirectSqlConfigured(): boolean {
  return resolveDbConfig() !== null
}

interface GlobalSqlState {
  signature: string
  pool: Pool
  schemaReady: boolean
  retryAfterMs: number
  initPromise: Promise<void> | null
}

const globalForSql = globalThis as unknown as {
  __giaphaSqlState?: GlobalSqlState
}

export function getPool(): Pool | null {
  const cfg = resolveDbConfig()
  if (!cfg) return null

  const existing = globalForSql.__giaphaSqlState
  if (existing && existing.signature === cfg.signature) {
    return existing.pool
  }

  if (existing) {
    void existing.pool.end().catch(() => {})
  }

  const pool = mysql.createPool(cfg.options)
  globalForSql.__giaphaSqlState = {
    signature: cfg.signature,
    pool,
    schemaReady: false,
    retryAfterMs: 0,
    initPromise: null
  }
  return pool
}

function autoMigrateEnabled(): boolean {
  const raw = process.env.DB_AUTO_MIGRATE?.trim().toLowerCase()
  if (raw === 'false' || raw === '0') return false
  return true
}

async function verifyTables(pool: Pool): Promise<void> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT TABLE_NAME AS table_name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`
  )
  const existing = new Set(
    rows.map((r) => String(r.table_name ?? r.TABLE_NAME ?? '').toLowerCase())
  )
  const missing = REQUIRED_TABLES.filter((t) => !existing.has(t))
  if (missing.length > 0) {
    throw new Error(
      `Database is missing required Gia Pha tables (${missing.join(', ')}) with DB_AUTO_MIGRATE=false`
    )
  }
}

async function ensureTables(pool: Pool): Promise<void> {
  for (const stmt of SCHEMA_STATEMENTS) {
    await pool.query(stmt)
  }
}

export async function ensureReady(): Promise<Pool> {
  const pool = getPool()
  const state = globalForSql.__giaphaSqlState
  if (!pool || !state) {
    throw new Error(
      'Cơ sở dữ liệu chưa được cấu hình (hãy đặt DATABASE_URL hoặc TIDB_HOST)'
    )
  }

  if (state.schemaReady) return pool
  if (Date.now() < state.retryAfterMs) {
    throw new Error('Đang thử kết nối lại cơ sở dữ liệu, vui lòng đợi giây lát')
  }

  if (!state.initPromise) {
    state.initPromise = (async () => {
      try {
        if (autoMigrateEnabled()) {
          await ensureTables(pool)
        } else {
          await verifyTables(pool)
        }
        state.schemaReady = true
        state.retryAfterMs = 0
      } catch (err) {
        state.retryAfterMs = Date.now() + 5_000
        throw err
      } finally {
        state.initPromise = null
      }
    })()
  }

  await state.initPromise
  return pool
}

function isTransientDisconnect(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: string; fatal?: boolean }
  return (
    e.code === 'PROTOCOL_CONNECTION_LOST' ||
    e.code === 'ECONNRESET' ||
    e.code === 'EPIPE' ||
    e.code === 'ETIMEDOUT' ||
    Boolean(e.fatal)
  )
}

export type SqlParam = string | number | boolean | Date | Buffer | null

export async function queryRows<T extends RowDataPacket = RowDataPacket>(
  sql: string,
  params: SqlParam[] = []
): Promise<T[]> {
  const pool = await ensureReady()
  try {
    const [rows] = await pool.execute<T[]>(sql, params)
    return rows
  } catch (err) {
    if (isTransientDisconnect(err)) {
      const [rows] = await pool.execute<T[]>(sql, params)
      return rows
    }
    throw err
  }
}

export async function execStatement(
  sql: string,
  params: SqlParam[] = []
): Promise<ResultSetHeader> {
  const pool = await ensureReady()
  try {
    const [result] = await pool.execute<ResultSetHeader>(sql, params)
    return result
  } catch (err) {
    if (isTransientDisconnect(err)) {
      const [result] = await pool.execute<ResultSetHeader>(sql, params)
      return result
    }
    throw err
  }
}

export async function withTransaction<T>(
  fn: (conn: PoolConnection) => Promise<T>
): Promise<T> {
  const pool = await ensureReady()
  let conn: PoolConnection
  try {
    conn = await pool.getConnection()
    await conn.ping()
  } catch {
    conn = await pool.getConnection()
  }

  try {
    await conn.beginTransaction()
    const out = await fn(conn)
    await conn.commit()
    return out
  } catch (err) {
    await conn.rollback().catch(() => {})
    throw err
  } finally {
    conn.release()
  }
}
