import type { GiaphaApiClient } from '@/lib/api/http'
import { ApiError } from '@/lib/api/types'
import type { GalleryItem } from '@/types'
import { getAvatarUrl } from '@/utils/avatar'
import { GalleryItemNotUpdatedError } from '@/utils/writeErrors'

export const GALLERY_PAGE_SIZE = 24
export const SIGNED_URL_TTL_SECONDS = 60 * 60
export const GALLERY_RESIGN_AFTER_MS = 55 * 60 * 1000
export const GALLERY_FRESH_URL_MS = 60 * 1000

export function shouldResignGallery({
  signedAt,
  now,
  alreadyResigned,
  imageFailed = false
}: {
  signedAt: number
  now: number
  alreadyResigned: boolean
  imageFailed?: boolean
}) {
  if (alreadyResigned) return false
  const age = now - signedAt
  if (imageFailed) return age >= GALLERY_FRESH_URL_MS
  return age >= GALLERY_RESIGN_AFTER_MS
}

export const GALLERY_BUCKET = 'gallery'

export class GallerySigningError extends Error {
  constructor(detail: string) {
    super(`Cannot load gallery images: ${detail}.`)
    this.name = 'GallerySigningError'
  }
}

export interface GalleryPage {
  items: GalleryItem[]
  page: number
  pageCount: number
  total: number
}

export function parseGalleryPage(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value
  if (!raw || !/^\d+$/.test(raw)) return 1
  const page = Number(raw)
  return Number.isSafeInteger(page) && page > 0 ? page : 1
}

export function getGalleryPageCount(total: number) {
  return Math.max(1, Math.ceil(total / GALLERY_PAGE_SIZE))
}

export async function loadGalleryPage(
  api: GiaphaApiClient,
  requestedPage: number,
  personId?: string | null
): Promise<GalleryPage> {
  const page = Math.max(1, Math.floor(requestedPage) || 1)
  const data = await api.listGallery({
    page,
    limit: GALLERY_PAGE_SIZE,
    personId: personId || undefined
  })

  return {
    items: (data.items ?? []).map((item) => {
      const storagePath = item.storage_path || item.image_url
      const resolvedUrl = getAvatarUrl(storagePath) ?? ''
      return {
        ...item,
        image_url: resolvedUrl,
        image_error: !resolvedUrl,
        storage_path: storagePath,
        person_ids: item.person_ids ?? []
      }
    }),
    page: data.page,
    pageCount: data.pageCount,
    total: data.total
  }
}

export class GalleryItemNotDeletedError extends Error {
  constructor() {
    super('Gallery item not deleted')
    this.name = 'GalleryItemNotDeletedError'
  }
}

export async function deleteGalleryItem(
  api: GiaphaApiClient,
  item: Pick<GalleryItem, 'id' | 'image_url' | 'storage_path'>
): Promise<{ fileRemoved: boolean }> {
  try {
    await api.deleteGalleryItem(item.id)
    return { fileRemoved: true }
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 403 ||
        err.status === 404 ||
        err.code === 'GALLERY_NOT_DELETED')
    ) {
      throw new GalleryItemNotDeletedError()
    }
    throw err
  }
}

export interface GalleryItemFields {
  title: string
  description: string | null
  event_date: string | null
}

export async function saveGalleryItem(
  api: GiaphaApiClient,
  options: {
    initialData?: Pick<GalleryItem, 'id' | 'image_url' | 'storage_path'> | null
    fields: GalleryItemFields
    imagePath: string
    uploadedPath?: string | null
    createdBy?: string | null
    personIds?: string[]
    updateTags?: boolean
  }
): Promise<string | null> {
  const { initialData, fields, imagePath, personIds, updateTags } = options

  if (initialData) {
    try {
      await api.updateGalleryItem(initialData.id, {
        ...fields,
        image_url: imagePath,
        ...(updateTags
          ? { person_ids: personIds ?? [], has_person_ids: true }
          : {})
      })
      return initialData.id
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.status === 403 ||
          err.status === 404 ||
          err.code === 'GALLERY_NOT_UPDATED')
      ) {
        throw new GalleryItemNotUpdatedError()
      }
      throw err
    }
  }

  const created = await api.createGalleryItem({
    ...fields,
    image_url: imagePath,
    person_ids: personIds ?? [],
    has_person_ids: true
  })
  return created?.id ?? null
}

export const MEMBER_PHOTOS_SHOWN = 12

export async function loadMemberPhotos(
  api: GiaphaApiClient,
  personId: string
): Promise<{ items: GalleryItem[]; total: number }> {
  try {
    const { items, total } = await loadGalleryPage(api, 1, personId)
    return {
      items: items
        .filter((item) => item.image_url)
        .slice(0, MEMBER_PHOTOS_SHOWN),
      total
    }
  } catch (err) {
    console.error('Cannot load member photos:', err)
    return { items: [], total: 0 }
  }
}
