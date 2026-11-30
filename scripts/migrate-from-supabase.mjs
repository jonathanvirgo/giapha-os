#!/usr/bin/env node
/**
 * Migrate all GiaPha-OS data & images from Supabase (PostgreSQL + Storage)
 * into Unified Go API (MySQL `giapha` + `/api/upload/image`).
 *
 * Usage:
 *   node scripts/migrate-from-supabase.mjs [--dry-run] [--skip-media] [--out scripts/migrated-giapha-mysql.sql]
 *
 * Required env (auto-loads `.env` / `.env.local` if present):
 *   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)
 *   SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY)
 *
 * Supabase Auth (pick one):
 *   1) SUPABASE_SERVICE_ROLE_KEY=...
 *   2) SUPABASE_ADMIN_EMAIL=... and SUPABASE_ADMIN_PASSWORD=...
 *
 * Optional lossless password hash migration (keeps users' existing bcrypt passwords):
 *   SUPABASE_DB_URL=postgresql://...  (uses `psql` CLI if available)
 *   OR MIGRATION_DEFAULT_PASSWORD_HASH='$2a$10$...' (bcrypt hash for accounts without exported hash)
 *
 * Media upload via Unified Go API (required unless --skip-media or --dry-run):
 *   GO_API_URL=https://api.dinhduongtot.net (or GIAPHA_API_URL)
 *   GO_API_KEY=... (matches API_KEY in unified-project/services/go/.env)
 *   GO_UPLOAD_PROVIDER= (optional: cloudinary | imgbb | freeimage | imagekit | postimages | telegram | local)
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const PAGE_SIZE = 1000
const DEFAULT_OUT = path.resolve(
  process.cwd(),
  'scripts/migrated-giapha-mysql.sql'
)
const MEDIA_CACHE_PATH = path.resolve(
  process.cwd(),
  'scripts/.migration-media-cache.json'
)
// Valid bcrypt-formatted placeholder that matches no real password (users reset via Forgot Password).
const UNUSABLE_BCRYPT_HASH =
  '$2a$10$000000000000000000000u0000000000000000000000000000000'

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
  for (const raw of lines) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const idx = line.indexOf('=')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    let val = line.slice(idx + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    if (process.env[key] === undefined) {
      process.env[key] = val
    }
  }
}

function parseArgs(argv) {
  const args = { dryRun: false, skipMedia: false, out: DEFAULT_OUT }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') args.dryRun = true
    else if (arg === '--skip-media') args.skipMedia = true
    else if (arg === '--out' && argv[i + 1]) {
      args.out = path.resolve(process.cwd(), argv[++i])
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/migrate-from-supabase.mjs [--dry-run] [--skip-media] [--out path/to/output.sql]'
      )
      process.exit(0)
    }
  }
  return args
}

function env(name, ...fallbacks) {
  for (const key of [name, ...fallbacks]) {
    const val = process.env[key]?.trim()
    if (val) return val
  }
  return ''
}

function sqlString(value) {
  if (value === null || value === undefined) return 'NULL'
  const s = String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\x1a/g, '\\Z')
  return `'${s}'`
}

function sqlInt(value) {
  if (value === null || value === undefined || value === '') return 'NULL'
  const n = Number(value)
  return Number.isFinite(n) ? String(Math.trunc(n)) : 'NULL'
}

function sqlBool(value) {
  return value ? '1' : '0'
}

function sqlDateTime(value) {
  if (!value) return 'NULL'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return 'NULL'
  const iso = d.toISOString() // YYYY-MM-DDTHH:mm:ss.sssZ
  return `'${iso.slice(0, 10)} ${iso.slice(11, 23)}'`
}

function sqlDate(value) {
  if (!value) return 'NULL'
  const s = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return `'${s.slice(0, 10)}'`
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return 'NULL'
  return `'${d.toISOString().slice(0, 10)}'`
}

function extractSupabaseBucketPath(rawValue, expectedBucket) {
  if (!rawValue || typeof rawValue !== 'string') return null
  const trimmed = rawValue.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const url = new URL(trimmed)
      const marker = `/storage/v1/object/`
      const idx = url.pathname.indexOf(marker)
      if (idx === -1) return { externalUrl: trimmed }
      const rest = url.pathname.slice(idx + marker.length)
      // rest is: public/<bucket>/<path> | sign/<bucket>/<path> | authenticated/<bucket>/<path>
      const parts = rest.split('/')
      if (parts.length < 3) return { externalUrl: trimmed }
      const bucket = parts[1]
      const objectPath = decodeURIComponent(parts.slice(2).join('/'))
      return { bucket, objectPath }
    } catch {
      return null
    }
  }
  return { bucket: expectedBucket, objectPath: trimmed.replace(/^\/+/, '') }
}

async function authenticateSupabase(supabaseUrl, anonKey, serviceRoleKey) {
  if (serviceRoleKey) {
    return {
      apiKey: serviceRoleKey,
      bearer: serviceRoleKey,
      mode: 'service_role'
    }
  }
  const email = env('SUPABASE_ADMIN_EMAIL')
  const password = env('SUPABASE_ADMIN_PASSWORD')
  if (!email || !password) {
    throw new Error(
      'Set either SUPABASE_SERVICE_ROLE_KEY or (SUPABASE_ADMIN_EMAIL + SUPABASE_ADMIN_PASSWORD).'
    )
  }
  if (!anonKey) {
    throw new Error(
      'Missing SUPABASE_ANON_KEY / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY.'
    )
  }

  const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email, password })
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) {
    throw new Error(
      `Supabase admin login failed (${res.status}): ${data.error_description || data.msg || data.error || res.statusText}`
    )
  }
  return {
    apiKey: anonKey,
    bearer: data.access_token,
    mode: 'admin_password'
  }
}

async function fetchAllTable(supabaseUrl, auth, table, orderCol = 'id') {
  const rows = []
  let from = 0
  while (true) {
    const to = from + PAGE_SIZE - 1
    const qs = orderCol
      ? `?select=*&order=${encodeURIComponent(orderCol)}.asc`
      : '?select=*'
    const res = await fetch(`${supabaseUrl}/rest/v1/${table}${qs}`, {
      headers: {
        apikey: auth.apiKey,
        Authorization: `Bearer ${auth.bearer}`,
        Range: `${from}-${to}`,
        'Range-Unit': 'items'
      }
    })
    if (res.status === 416) break
    if (!res.ok) {
      const txt = await res.text()
      // Older installs might not have optional tables like gallery_item_persons
      if (res.status === 404 || txt.includes('PGRST205')) {
        console.warn(
          `  [warn] Table "${table}" not found on Supabase; skipping.`
        )
        return []
      }
      throw new Error(`Failed reading ${table} (${res.status}): ${txt}`)
    }
    const batch = await res.json()
    if (!Array.isArray(batch) || batch.length === 0) break
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) break
    from += PAGE_SIZE
  }
  return rows
}

async function fetchUsers(supabaseUrl, auth) {
  // 1) Try get_admin_users RPC (works for both service_role & logged-in admin)
  const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/get_admin_users`, {
    method: 'POST',
    headers: {
      apikey: auth.apiKey,
      Authorization: `Bearer ${auth.bearer}`,
      'Content-Type': 'application/json'
    },
    body: '{}'
  })
  if (rpcRes.ok) {
    const users = await rpcRes.json()
    if (Array.isArray(users) && users.length > 0) {
      return users
    }
  }

  // 2) Fallback when service_role is used: Auth Admin API + profiles table
  if (auth.mode === 'service_role') {
    const profiles = await fetchAllTable(supabaseUrl, auth, 'profiles', 'id')
    const profileMap = new Map(profiles.map((p) => [p.id, p]))
    const out = []
    let page = 1
    while (true) {
      const res = await fetch(
        `${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=1000`,
        {
          headers: {
            apikey: auth.apiKey,
            Authorization: `Bearer ${auth.bearer}`
          }
        }
      )
      if (!res.ok) break
      const data = await res.json()
      const list = data.users ?? []
      if (list.length === 0) break
      for (const u of list) {
        const p = profileMap.get(u.id)
        out.push({
          id: u.id,
          email: u.email,
          role: p?.role ?? 'member',
          is_active: p?.is_active ?? false,
          locked_at: p?.locked_at ?? null,
          created_at: u.created_at
        })
      }
      if (list.length < 1000) break
      page++
    }
    return out
  }

  throw new Error(
    'Could not read users from Supabase (RPC get_admin_users failed). Ensure the login account has admin role or supply SUPABASE_SERVICE_ROLE_KEY.'
  )
}

function fetchPasswordHashesFromPg(dbUrl) {
  const map = new Map()
  if (!dbUrl) return map
  const sql =
    "SELECT id::text, COALESCE(encrypted_password, ''), COALESCE(to_char(email_confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'), '') FROM auth.users;"

  let raw = ''
  try {
    raw = execFileSync('psql', [dbUrl, '-At', '-F', '\t', '-c', sql], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      console.log(
        '  [pg] Local `psql` not found; trying Docker postgres:16-alpine...'
      )
      try {
        raw = execFileSync(
          'docker',
          [
            'run',
            '--rm',
            '--network',
            'host',
            '-e',
            `SUPABASE_DB_URL=${dbUrl}`,
            'postgres:16-alpine',
            'sh',
            '-c',
            'psql "$SUPABASE_DB_URL" -At -F "\t" -c "$1"',
            '_',
            sql
          ],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
        )
      } catch (dockerErr) {
        console.warn(
          `  [warn] Could not read auth.users via Docker psql (${dockerErr.message}). Falling back to default password hash.`
        )
        return map
      }
    } else {
      console.warn(
        `  [warn] Could not read auth.users via psql (${err.message}). Falling back to default password hash.`
      )
      return map
    }
  }

  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [id, hash, verifiedAt] = line.split('\t')
    if (id && hash) {
      map.set(id.trim(), {
        hash: hash.trim(),
        verifiedAt: verifiedAt?.trim() || null
      })
    }
  }
  console.log(
    `  [pg] Exported ${map.size} bcrypt password hashes from Supabase auth.users.`
  )
  return map
}

async function downloadSupabaseImage(supabaseUrl, auth, bucket, objectPath) {
  const encodedPath = objectPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')

  // Try authenticated download first
  const authUrl = `${supabaseUrl}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${encodedPath}`
  let res = await fetch(authUrl, {
    headers: {
      apikey: auth.apiKey,
      Authorization: `Bearer ${auth.bearer}`
    }
  })

  // Fallback to signed URL if authenticated endpoint isn't permitted
  if (!res.ok) {
    const signRes = await fetch(
      `${supabaseUrl}/storage/v1/object/sign/${encodeURIComponent(bucket)}/${encodedPath}`,
      {
        method: 'POST',
        headers: {
          apikey: auth.apiKey,
          Authorization: `Bearer ${auth.bearer}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ expiresIn: 120 })
      }
    )
    if (signRes.ok) {
      const signData = await signRes.json()
      const signedPath = signData.signedURL || signData.signedUrl
      if (signedPath) {
        const fullSignedUrl = signedPath.startsWith('http')
          ? signedPath
          : `${supabaseUrl}/storage/v1${signedPath.startsWith('/') ? '' : '/'}${signedPath}`
        res = await fetch(fullSignedUrl)
      }
    }
  }

  if (!res.ok) {
    throw new Error(
      `Download ${bucket}/${objectPath} failed (${res.status} ${res.statusText})`
    )
  }

  const contentType = res.headers.get('content-type') || 'image/jpeg'
  const buffer = Buffer.from(await res.arrayBuffer())
  return { buffer, contentType }
}

async function uploadToGoApi(
  goApiUrl,
  goApiKey,
  provider,
  buffer,
  filename,
  contentType
) {
  const qs = provider ? `?provider=${encodeURIComponent(provider)}` : ''
  const form = new FormData()
  form.append('file', new Blob([buffer], { type: contentType }), filename)

  const headers = {}
  if (goApiKey) headers['x-api-key'] = goApiKey

  const res = await fetch(`${goApiUrl}/api/upload/image${qs}`, {
    method: 'POST',
    headers,
    body: form
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.url) {
    throw new Error(
      `Go API upload failed (${res.status}): ${data.error || data.message || JSON.stringify(data)}`
    )
  }
  return String(data.url)
}

function loadMediaCache() {
  if (!fs.existsSync(MEDIA_CACHE_PATH)) return {}
  try {
    return JSON.parse(fs.readFileSync(MEDIA_CACHE_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function saveMediaCache(cache) {
  fs.mkdirSync(path.dirname(MEDIA_CACHE_PATH), { recursive: true })
  fs.writeFileSync(MEDIA_CACHE_PATH, JSON.stringify(cache, null, 2) + '\n')
}

async function migrateMediaReference({
  rawValue,
  bucket,
  supabaseUrl,
  auth,
  goApiUrl,
  goApiKey,
  provider,
  cache,
  dryRun,
  skipMedia
}) {
  if (!rawValue) return null
  const parsed = extractSupabaseBucketPath(rawValue, bucket)
  if (!parsed) return null
  if ('externalUrl' in parsed) return parsed.externalUrl
  if (skipMedia) return rawValue

  const cacheKey = `${parsed.bucket}:${parsed.objectPath}`
  if (cache[cacheKey]) {
    return cache[cacheKey]
  }
  if (dryRun) {
    return `[DRY-RUN upload ${cacheKey}]`
  }

  const { buffer, contentType } = await downloadSupabaseImage(
    supabaseUrl,
    auth,
    parsed.bucket,
    parsed.objectPath
  )
  const filename = path.basename(parsed.objectPath) || 'image.jpg'
  const newUrl = await uploadToGoApi(
    goApiUrl,
    goApiKey,
    provider,
    buffer,
    filename,
    contentType
  )
  cache[cacheKey] = newUrl
  saveMediaCache(cache)
  return newUrl
}

function buildSchemaSql() {
  return `-- Generated by scripts/migrate-from-supabase.mjs
-- Target: Unified Go API MySQL module (DB_GIAPHA)

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS users (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS persons (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS person_details_private (
  person_id CHAR(36) NOT NULL PRIMARY KEY,
  phone_number VARCHAR(100) NULL,
  occupation VARCHAR(255) NULL,
  current_residence TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_private_person FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS relationships (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS custom_events (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS family_settings (
  id CHAR(36) NOT NULL PRIMARY KEY,
  default_root_id CHAR(36) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_family_settings_default_root (default_root_id),
  CONSTRAINT fk_settings_root FOREIGN KEY (default_root_id) REFERENCES persons(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gallery_items (
  id CHAR(36) NOT NULL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  description TEXT NULL,
  image_url VARCHAR(1024) NOT NULL,
  event_date DATE NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by CHAR(36) NULL,
  INDEX idx_gallery_event_date (event_date),
  INDEX idx_gallery_created_at (created_at),
  CONSTRAINT fk_gallery_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gallery_item_persons (
  gallery_item_id CHAR(36) NOT NULL,
  person_id CHAR(36) NOT NULL,
  PRIMARY KEY (gallery_item_id, person_id),
  INDEX idx_gallery_item_persons_person_id (person_id),
  CONSTRAINT fk_gip_item FOREIGN KEY (gallery_item_id) REFERENCES gallery_items(id) ON DELETE CASCADE,
  CONSTRAINT fk_gip_person FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`
}

async function main() {
  loadDotEnv(path.resolve(process.cwd(), '.env.local'))
  loadDotEnv(path.resolve(process.cwd(), '.env'))

  const args = parseArgs(process.argv.slice(2))
  const supabaseUrl = env('SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(
    /\/+$/,
    ''
  )
  const anonKey = env(
    'SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY'
  )
  const serviceRoleKey = env('SUPABASE_SERVICE_ROLE_KEY')
  const supabaseDbUrl = env('SUPABASE_DB_URL')
  const defaultPasswordHash =
    env('MIGRATION_DEFAULT_PASSWORD_HASH') || UNUSABLE_BCRYPT_HASH
  const goApiUrl = env('GO_API_URL', 'GIAPHA_API_URL').replace(/\/+$/, '')
  const goApiKey = env('GO_API_KEY')
  const provider = env('GO_UPLOAD_PROVIDER')

  if (!supabaseUrl) {
    throw new Error('Missing SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL).')
  }
  if (!args.skipMedia && !args.dryRun && !goApiUrl) {
    throw new Error(
      'Missing GO_API_URL (or GIAPHA_API_URL) for uploading images. Pass --skip-media to skip media upload.'
    )
  }

  console.log(`Connecting to Supabase: ${supabaseUrl}`)
  const auth = await authenticateSupabase(supabaseUrl, anonKey, serviceRoleKey)
  console.log(`Authenticated via ${auth.mode}.`)

  console.log('Reading Supabase tables...')
  const [
    users,
    persons,
    privateDetails,
    relationships,
    customEvents,
    familySettings,
    galleryItems,
    galleryItemPersons
  ] = await Promise.all([
    fetchUsers(supabaseUrl, auth),
    fetchAllTable(supabaseUrl, auth, 'persons', 'id'),
    fetchAllTable(supabaseUrl, auth, 'person_details_private', 'person_id'),
    fetchAllTable(supabaseUrl, auth, 'relationships', 'id'),
    fetchAllTable(supabaseUrl, auth, 'custom_events', 'id'),
    fetchAllTable(supabaseUrl, auth, 'family_settings', 'id'),
    fetchAllTable(supabaseUrl, auth, 'gallery_items', 'id'),
    fetchAllTable(supabaseUrl, auth, 'gallery_item_persons', 'gallery_item_id')
  ])

  const pgHashes = fetchPasswordHashesFromPg(supabaseDbUrl)

  console.log(
    `Fetched: ${users.length} users, ${persons.length} persons, ${privateDetails.length} private details, ` +
      `${relationships.length} relationships, ${customEvents.length} custom events, ` +
      `${familySettings.length} settings, ${galleryItems.length} gallery items, ${galleryItemPersons.length} gallery tags.`
  )

  const mediaCache = loadMediaCache()
  let migratedAvatars = 0
  let failedAvatars = 0
  let migratedGallery = 0
  let failedGallery = 0

  for (const person of persons) {
    if (!person.avatar_url) continue
    try {
      const nextUrl = await migrateMediaReference({
        rawValue: person.avatar_url,
        bucket: 'avatars',
        supabaseUrl,
        auth,
        goApiUrl,
        goApiKey,
        provider,
        cache: mediaCache,
        dryRun: args.dryRun,
        skipMedia: args.skipMedia
      })
      person.avatar_url = nextUrl
      migratedAvatars++
    } catch (err) {
      failedAvatars++
      console.error(
        `  [error] Avatar migration failed for person ${person.id} (${person.full_name}): ${err.message}`
      )
    }
  }

  for (const item of galleryItems) {
    if (!item.image_url) continue
    try {
      const nextUrl = await migrateMediaReference({
        rawValue: item.image_url,
        bucket: 'gallery',
        supabaseUrl,
        auth,
        goApiUrl,
        goApiKey,
        provider,
        cache: mediaCache,
        dryRun: args.dryRun,
        skipMedia: args.skipMedia
      })
      if (nextUrl) item.image_url = nextUrl
      migratedGallery++
    } catch (err) {
      failedGallery++
      console.error(
        `  [error] Gallery migration failed for item ${item.id} (${item.title}): ${err.message}`
      )
    }
  }

  console.log(
    `Media summary: avatars=${migratedAvatars} ok / ${failedAvatars} failed; gallery=${migratedGallery} ok / ${failedGallery} failed.`
  )

  if (args.dryRun) {
    console.log('Dry-run complete. No SQL file written and no media uploaded.')
    return
  }

  const userIds = new Set(users.map((u) => u.id))
  const personIds = new Set(persons.map((p) => p.id))
  const galleryIds = new Set(galleryItems.map((g) => g.id))

  const lines = [buildSchemaSql(), 'START TRANSACTION;']

  for (const u of users) {
    const pgInfo = pgHashes.get(u.id)
    const passwordHash = pgInfo?.hash || defaultPasswordHash
    const verifiedAt =
      pgInfo?.verifiedAt || u.created_at || new Date().toISOString()
    const role = u.role === 'admin' || u.role === 'editor' ? u.role : 'member'
    lines.push(
      `INSERT INTO users (id, email, password_hash, role, is_active, locked_at, email_verified_at, session_version, created_at, updated_at) VALUES (` +
        `${sqlString(u.id)}, ${sqlString(String(u.email).trim().toLowerCase())}, ${sqlString(passwordHash)}, ${sqlString(role)}, ${sqlBool(u.is_active)}, ` +
        `${sqlDateTime(u.locked_at)}, ${sqlDateTime(verifiedAt)}, 1, ${sqlDateTime(u.created_at || new Date().toISOString())}, ${sqlDateTime(u.updated_at || u.created_at || new Date().toISOString())}` +
        `) ON DUPLICATE KEY UPDATE email=VALUES(email), role=VALUES(role), is_active=VALUES(is_active), locked_at=VALUES(locked_at), updated_at=VALUES(updated_at);`
    )
  }

  for (const p of persons) {
    const gender =
      p.gender === 'male' || p.gender === 'female' ? p.gender : 'other'
    lines.push(
      `INSERT INTO persons (id, full_name, gender, birth_year, birth_month, birth_day, death_year, death_month, death_day, death_lunar_year, death_lunar_month, death_lunar_day, is_deceased, is_in_law, birth_order, generation, other_names, avatar_url, note, burial_place, created_at, updated_at) VALUES (` +
        `${sqlString(p.id)}, ${sqlString(p.full_name)}, ${sqlString(gender)}, ` +
        `${sqlInt(p.birth_year)}, ${sqlInt(p.birth_month)}, ${sqlInt(p.birth_day)}, ` +
        `${sqlInt(p.death_year)}, ${sqlInt(p.death_month)}, ${sqlInt(p.death_day)}, ` +
        `${sqlInt(p.death_lunar_year)}, ${sqlInt(p.death_lunar_month)}, ${sqlInt(p.death_lunar_day)}, ` +
        `${sqlBool(p.is_deceased)}, ${sqlBool(p.is_in_law)}, ${sqlInt(p.birth_order)}, ${sqlInt(p.generation)}, ` +
        `${sqlString(p.other_names)}, ${sqlString(p.avatar_url)}, ${sqlString(p.note)}, ${sqlString(p.burial_place)}, ` +
        `${sqlDateTime(p.created_at || new Date().toISOString())}, ${sqlDateTime(p.updated_at || p.created_at || new Date().toISOString())}` +
        `) ON DUPLICATE KEY UPDATE full_name=VALUES(full_name), gender=VALUES(gender), birth_year=VALUES(birth_year), birth_month=VALUES(birth_month), birth_day=VALUES(birth_day), death_year=VALUES(death_year), death_month=VALUES(death_month), death_day=VALUES(death_day), death_lunar_year=VALUES(death_lunar_year), death_lunar_month=VALUES(death_lunar_month), death_lunar_day=VALUES(death_lunar_day), is_deceased=VALUES(is_deceased), is_in_law=VALUES(is_in_law), birth_order=VALUES(birth_order), generation=VALUES(generation), other_names=VALUES(other_names), avatar_url=VALUES(avatar_url), note=VALUES(note), burial_place=VALUES(burial_place), updated_at=VALUES(updated_at);`
    )
  }

  for (const d of privateDetails) {
    if (!personIds.has(d.person_id)) continue
    lines.push(
      `INSERT INTO person_details_private (person_id, phone_number, occupation, current_residence, created_at, updated_at) VALUES (` +
        `${sqlString(d.person_id)}, ${sqlString(d.phone_number)}, ${sqlString(d.occupation)}, ${sqlString(d.current_residence)}, ` +
        `${sqlDateTime(d.created_at || new Date().toISOString())}, ${sqlDateTime(d.updated_at || d.created_at || new Date().toISOString())}` +
        `) ON DUPLICATE KEY UPDATE phone_number=VALUES(phone_number), occupation=VALUES(occupation), current_residence=VALUES(current_residence), updated_at=VALUES(updated_at);`
    )
  }

  for (const r of relationships) {
    if (!personIds.has(r.person_a) || !personIds.has(r.person_b)) continue
    lines.push(
      `INSERT INTO relationships (id, type, person_a, person_b, note, created_at, updated_at) VALUES (` +
        `${sqlString(r.id)}, ${sqlString(r.type)}, ${sqlString(r.person_a)}, ${sqlString(r.person_b)}, ${sqlString(r.note)}, ` +
        `${sqlDateTime(r.created_at || new Date().toISOString())}, ${sqlDateTime(r.updated_at || r.created_at || new Date().toISOString())}` +
        `) ON DUPLICATE KEY UPDATE note=VALUES(note), updated_at=VALUES(updated_at);`
    )
  }

  for (const e of customEvents) {
    const createdBy =
      e.created_by && userIds.has(e.created_by) ? e.created_by : null
    const recurrence =
      e.recurrence === 'yearly_solar' || e.recurrence === 'yearly_lunar'
        ? e.recurrence
        : 'none'
    lines.push(
      `INSERT INTO custom_events (id, name, content, event_date, location, recurrence, created_by, created_at, updated_at) VALUES (` +
        `${sqlString(e.id)}, ${sqlString(e.name)}, ${sqlString(e.content)}, ${sqlDate(e.event_date)}, ${sqlString(e.location)}, ` +
        `${sqlString(recurrence)}, ${sqlString(createdBy)}, ` +
        `${sqlDateTime(e.created_at || new Date().toISOString())}, ${sqlDateTime(e.updated_at || e.created_at || new Date().toISOString())}` +
        `) ON DUPLICATE KEY UPDATE name=VALUES(name), content=VALUES(content), event_date=VALUES(event_date), location=VALUES(location), recurrence=VALUES(recurrence), updated_at=VALUES(updated_at);`
    )
  }

  for (const s of familySettings) {
    const rootId =
      s.default_root_id && personIds.has(s.default_root_id)
        ? s.default_root_id
        : null
    lines.push(
      `INSERT INTO family_settings (id, default_root_id, updated_at) VALUES (` +
        `${sqlString(s.id)}, ${sqlString(rootId)}, ${sqlDateTime(s.updated_at || new Date().toISOString())}` +
        `) ON DUPLICATE KEY UPDATE default_root_id=VALUES(default_root_id), updated_at=VALUES(updated_at);`
    )
  }

  for (const g of galleryItems) {
    const createdBy =
      g.created_by && userIds.has(g.created_by) ? g.created_by : null
    lines.push(
      `INSERT INTO gallery_items (id, title, description, image_url, event_date, created_at, created_by) VALUES (` +
        `${sqlString(g.id)}, ${sqlString(g.title)}, ${sqlString(g.description)}, ${sqlString(g.image_url)}, ${sqlDate(g.event_date)}, ` +
        `${sqlDateTime(g.created_at || new Date().toISOString())}, ${sqlString(createdBy)}` +
        `) ON DUPLICATE KEY UPDATE title=VALUES(title), description=VALUES(description), image_url=VALUES(image_url), event_date=VALUES(event_date);`
    )
  }

  for (const tag of galleryItemPersons) {
    if (!galleryIds.has(tag.gallery_item_id) || !personIds.has(tag.person_id)) {
      continue
    }
    lines.push(
      `INSERT IGNORE INTO gallery_item_persons (gallery_item_id, person_id) VALUES (${sqlString(tag.gallery_item_id)}, ${sqlString(tag.person_id)});`
    )
  }

  lines.push('COMMIT;', 'SET FOREIGN_KEY_CHECKS = 1;', '')

  fs.mkdirSync(path.dirname(args.out), { recursive: true })
  fs.writeFileSync(args.out, lines.join('\n'), 'utf8')
  console.log(`Wrote MySQL migration file: ${args.out}`)

  if (pgHashes.size === 0 && !env('MIGRATION_DEFAULT_PASSWORD_HASH')) {
    console.log(
      '\nNOTE: Password hashes were not exported (SUPABASE_DB_URL not provided).\n' +
        'Users can use "Quên mật khẩu" (Forgot Password) on the login page to set a new password,\n' +
        'or re-run this script with SUPABASE_DB_URL set to copy existing bcrypt hashes directly.'
    )
  }
}

main().catch((err) => {
  console.error('Migration failed:', err)
  process.exit(1)
})
