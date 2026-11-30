import type { GalleryItem } from '@/types'
import { isUuid } from '@/utils/uuid'

export const GALLERY_TAGS_TABLE = 'gallery_item_persons'

export class GalleryTagsNotSavedError extends Error {
  constructor(detail: string) {
    super(`Gallery tags not saved: ${detail}`)
    this.name = 'GalleryTagsNotSavedError'
  }
}

export function parseGalleryMember(
  value: string | string[] | undefined
): string | null {
  const raw = Array.isArray(value) ? value[0] : value
  return raw && isUuid(raw) ? raw : null
}

export function parseGalleryPhoto(
  value: string | string[] | undefined
): string | null {
  return parseGalleryMember(value)
}

export function galleryHref({
  page = 1,
  member,
  photo
}: {
  page?: number
  member?: string | null
  photo?: string | null
}) {
  const params = new URLSearchParams()
  if (member) params.set('member', member)
  if (page > 1) params.set('page', String(page))
  if (photo) params.set('photo', photo)
  const query = params.toString()
  return query ? `/dashboard/gallery?${query}` : '/dashboard/gallery'
}

export function sameIds(a: readonly string[], b: readonly string[]) {
  const left = new Set(a)
  const right = new Set(b)
  return left.size === right.size && [...left].every((id) => right.has(id))
}

/**
 * Go API `/gallery` already returns `person_ids` attached to every item.
 * Kept as a helper for backwards compatibility with callers.
 */
export async function attachGalleryTags(
  _api: unknown,
  items: GalleryItem[]
): Promise<GalleryItem[]> {
  return items.map((item) => ({
    ...item,
    person_ids: item.person_ids ?? []
  }))
}
