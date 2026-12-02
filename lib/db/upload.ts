import { createHash } from 'node:crypto'

export interface UploadedImageResult {
  url: string
  provider: string
}

function collectList(baseName: string): string[] {
  const out: string[] = []
  const direct = process.env[baseName]?.trim()
  if (direct) {
    for (const part of direct.split(',')) {
      const v = part.trim()
      if (v) out.push(v)
    }
  }
  for (let i = 1; i <= 10; i++) {
    const v = process.env[`${baseName}_${i}`]?.trim()
    if (v) out.push(v)
  }
  return out
}

interface CloudinaryCreds {
  cloudName: string
  apiKey: string
  apiSecret: string
}

function resolveCloudinaryCreds(): CloudinaryCreds[] {
  const creds: CloudinaryCreds[] = []
  for (const raw of collectList('CLOUDINARY_URL')) {
    const cleaned = raw.replace(/^cloudinary:\/\//i, '')
    const at = cleaned.lastIndexOf('@')
    const colon = cleaned.indexOf(':')
    if (colon > 0 && at > colon) {
      creds.push({
        apiKey: cleaned.slice(0, colon),
        apiSecret: cleaned.slice(colon + 1, at),
        cloudName: cleaned.slice(at + 1)
      })
    }
  }
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim()
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim()
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim()
  if (cloudName && apiKey && apiSecret) {
    creds.push({ cloudName, apiKey, apiSecret })
  }
  return creds
}

async function uploadCloudinary(
  data: Uint8Array,
  filename: string,
  mimeType: string
): Promise<UploadedImageResult> {
  const list = resolveCloudinaryCreds()
  if (list.length === 0) {
    throw new Error('Cloudinary credentials not configured')
  }
  let lastErr: Error | null = null
  for (const c of list) {
    try {
      const timestamp = String(Math.floor(Date.now() / 1000))
      const folder = 'giapha'
      const sigStr = `folder=${folder}&timestamp=${timestamp}${c.apiSecret}`
      const signature = createHash('sha1').update(sigStr, 'utf8').digest('hex')

      const form = new FormData()
      form.append(
        'file',
        new Blob([Buffer.from(data)], { type: mimeType }),
        filename
      )
      form.append('api_key', c.apiKey)
      form.append('timestamp', timestamp)
      form.append('folder', folder)
      form.append('signature', signature)

      const res = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(c.cloudName)}/image/upload`,
        {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(45_000)
        }
      )
      const json = (await res.json()) as {
        secure_url?: string
        error?: { message?: string }
      }
      if (res.ok && json.secure_url) {
        return { url: json.secure_url, provider: 'cloudinary' }
      }
      lastErr = new Error(
        json.error?.message || `Cloudinary HTTP ${res.status}`
      )
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
    }
  }
  throw lastErr ?? new Error('Cloudinary upload failed')
}

async function uploadImgbb(data: Uint8Array): Promise<UploadedImageResult> {
  const keys = collectList('IMGBB_API_KEY')
  if (keys.length === 0) {
    throw new Error('IMGBB_API_KEY not configured')
  }
  const base64 = Buffer.from(data).toString('base64')
  let lastErr: Error | null = null
  for (const key of keys) {
    try {
      const form = new FormData()
      form.append('image', base64)
      const res = await fetch(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(45_000)
        }
      )
      const json = (await res.json()) as {
        data?: { url?: string; display_url?: string }
        error?: { message?: string }
      }
      const url = json.data?.url || json.data?.display_url
      if (res.ok && url) {
        return { url, provider: 'imgbb' }
      }
      lastErr = new Error(json.error?.message || `ImgBB HTTP ${res.status}`)
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
    }
  }
  throw lastErr ?? new Error('ImgBB upload failed')
}

async function uploadFreeimage(data: Uint8Array): Promise<UploadedImageResult> {
  const keys = collectList('FREEIMAGE_API_KEY')
  if (keys.length === 0) {
    throw new Error('FREEIMAGE_API_KEY not configured')
  }
  const base64 = Buffer.from(data).toString('base64')
  let lastErr: Error | null = null
  for (const key of keys) {
    try {
      const form = new FormData()
      form.append('key', key)
      form.append('action', 'upload')
      form.append('source', base64)
      form.append('format', 'json')
      const res = await fetch('https://freeimage.host/api/1/upload', {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(45_000)
      })
      const json = (await res.json()) as {
        image?: { url?: string }
        error?: { message?: string }
      }
      if (res.ok && json.image?.url) {
        return { url: json.image.url, provider: 'freeimage' }
      }
      lastErr = new Error(json.error?.message || `Freeimage HTTP ${res.status}`)
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
    }
  }
  throw lastErr ?? new Error('Freeimage upload failed')
}

async function uploadTelegram(
  data: Uint8Array,
  filename: string,
  mimeType: string
): Promise<UploadedImageResult> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim()
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim()
  if (!botToken || !chatId) {
    throw new Error('TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not configured')
  }

  const form = new FormData()
  form.append('chat_id', chatId)
  form.append(
    'document',
    new Blob([Buffer.from(data)], { type: mimeType }),
    filename
  )

  const res = await fetch(
    `https://api.telegram.org/bot${botToken}/sendDocument`,
    {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(60_000)
    }
  )
  const json = (await res.json()) as {
    ok?: boolean
    description?: string
    result?: {
      document?: { file_id?: string }
      photo?: Array<{ file_id?: string }>
    }
  }
  const fileId =
    json.result?.document?.file_id ||
    json.result?.photo?.[json.result.photo.length - 1]?.file_id
  if (!res.ok || !json.ok || !fileId) {
    throw new Error(json.description || `Telegram HTTP ${res.status}`)
  }
  return {
    url: `/api/upload/telegram/${fileId}`,
    provider: 'telegram'
  }
}

export function isUploadConfigured(): boolean {
  return (
    resolveCloudinaryCreds().length > 0 ||
    collectList('IMGBB_API_KEY').length > 0 ||
    collectList('FREEIMAGE_API_KEY').length > 0 ||
    Boolean(
      process.env.TELEGRAM_BOT_TOKEN?.trim() &&
      process.env.TELEGRAM_CHAT_ID?.trim()
    )
  )
}

export async function uploadImageBytes(params: {
  data: Uint8Array
  filename: string
  mimeType: string
  requestedProvider?: string
}): Promise<UploadedImageResult> {
  const pref = (
    params.requestedProvider?.trim() ||
    process.env.IMAGE_DEFAULT_PROVIDER?.trim() ||
    'auto'
  ).toLowerCase()

  const providers =
    pref && pref !== 'auto'
      ? [pref]
      : ['cloudinary', 'imgbb', 'freeimage', 'telegram']

  const errors: string[] = []
  for (const p of providers) {
    try {
      if (p === 'cloudinary' && resolveCloudinaryCreds().length > 0) {
        return await uploadCloudinary(
          params.data,
          params.filename,
          params.mimeType
        )
      }
      if (p === 'imgbb' && collectList('IMGBB_API_KEY').length > 0) {
        return await uploadImgbb(params.data)
      }
      if (p === 'freeimage' && collectList('FREEIMAGE_API_KEY').length > 0) {
        return await uploadFreeimage(params.data)
      }
      if (
        p === 'telegram' &&
        process.env.TELEGRAM_BOT_TOKEN?.trim() &&
        process.env.TELEGRAM_CHAT_ID?.trim()
      ) {
        return await uploadTelegram(
          params.data,
          params.filename,
          params.mimeType
        )
      }
    } catch (err) {
      errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  if (errors.length === 0) {
    throw new Error(
      'Chưa cấu hình dịch vụ lưu trữ ảnh (CLOUDINARY_URL, IMGBB_API_KEY, FREEIMAGE_API_KEY hoặc TELEGRAM_BOT_TOKEN)'
    )
  }
  throw new Error(errors.join('; '))
}

/**
 * Fetches raw image bytes from Telegram Bot API for `/api/upload/telegram/<fileId>`
 * or `/api/telegram/stream/<fileId>` paths when running standalone on Vercel.
 */
export async function fetchTelegramImageById(
  fileId: string
): Promise<{ body: ArrayBuffer; contentType: string } | null> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim()
  if (!botToken || !/^[A-Za-z0-9_-]{10,256}$/.test(fileId)) return null

  const metaRes = await fetch(
    `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
    { cache: 'no-store', signal: AbortSignal.timeout(10_000) }
  )
  if (!metaRes.ok) return null
  const meta = (await metaRes.json()) as {
    ok?: boolean
    result?: { file_path?: string }
  }
  const filePath = meta.result?.file_path
  if (!meta.ok || !filePath) return null

  const fileRes = await fetch(
    `https://api.telegram.org/file/bot${botToken}/${filePath}`,
    { cache: 'no-store', signal: AbortSignal.timeout(20_000) }
  )
  if (!fileRes.ok) return null

  const lower = filePath.toLowerCase()
  let contentType = fileRes.headers.get('content-type') || ''
  if (!contentType.startsWith('image/')) {
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
      contentType = 'image/jpeg'
    } else if (lower.endsWith('.png')) {
      contentType = 'image/png'
    } else if (lower.endsWith('.webp')) {
      contentType = 'image/webp'
    } else if (lower.endsWith('.gif')) {
      contentType = 'image/gif'
    }
  }
  if (!contentType.startsWith('image/')) return null

  const body = await fileRes.arrayBuffer()
  return { body, contentType }
}
