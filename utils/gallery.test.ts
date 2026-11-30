import { describe, expect, test } from 'bun:test'

import type { GalleryItem } from '@/types'
import { fakeApiClient } from '@/utils/testing/fakeApiClient'
import { GalleryItemNotUpdatedError } from '@/utils/writeErrors'

import {
  deleteGalleryItem,
  GALLERY_PAGE_SIZE,
  GalleryItemNotDeletedError,
  getGalleryPageCount,
  loadGalleryPage,
  parseGalleryPage,
  saveGalleryItem,
  shouldResignGallery
} from './gallery'

function makeItems(count: number): GalleryItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `id-${i}`,
    title: `Ảnh ${i}`,
    description: null,
    image_url: `https://cdn.test/${i}.jpg`,
    event_date: null,
    created_at: '2026-01-01T00:00:00Z',
    created_by: null,
    person_ids: []
  }))
}

function galleryApi(rows: GalleryItem[]) {
  return fakeApiClient((req) => {
    const requestedPage = Number(req.query.get('page') ?? '1')
    const limit = Number(req.query.get('limit') ?? String(GALLERY_PAGE_SIZE))
    const total = rows.length
    const pageCount = Math.max(1, Math.ceil(total / limit))
    const page = Math.min(Math.max(1, requestedPage), pageCount)
    const start = (page - 1) * limit
    const items = rows.slice(start, start + limit)
    return {
      status: 200,
      body: { data: { items, page, pageCount, total } }
    }
  })
}

describe('parseGalleryPage', () => {
  test('reads positive integers and defaults to page 1', () => {
    expect(parseGalleryPage('3')).toBe(3)
    expect(parseGalleryPage(['2', '5'])).toBe(2)
    expect(parseGalleryPage(undefined)).toBe(1)
    expect(parseGalleryPage('0')).toBe(1)
    expect(parseGalleryPage('-2')).toBe(1)
    expect(parseGalleryPage('abc')).toBe(1)
    expect(parseGalleryPage('1.5')).toBe(1)
  })

  test('page count is at least 1', () => {
    expect(getGalleryPageCount(0)).toBe(1)
    expect(getGalleryPageCount(GALLERY_PAGE_SIZE)).toBe(1)
    expect(getGalleryPageCount(GALLERY_PAGE_SIZE + 1)).toBe(2)
  })
})

describe('loadGalleryPage', () => {
  test('30 images: loads paginated results via GET /gallery', async () => {
    const { client, calls } = galleryApi(makeItems(30))

    const first = await loadGalleryPage(client, 1)
    expect(first.items).toHaveLength(GALLERY_PAGE_SIZE)
    expect(first).toMatchObject({ page: 1, pageCount: 2, total: 30 })
    expect(calls[0].path).toBe('/gallery')
    expect(calls[0].query.get('page')).toBe('1')
    expect(calls[0].query.get('limit')).toBe(String(GALLERY_PAGE_SIZE))
    expect(first.items[0].image_url).toBe('https://cdn.test/0.jpg')
    expect(first.items[0].storage_path).toBe('https://cdn.test/0.jpg')
    expect(first.items[0].image_error).toBe(false)

    const second = await loadGalleryPage(client, 2)
    expect(second.items.map((item) => item.id)).toEqual(
      makeItems(30)
        .slice(GALLERY_PAGE_SIZE)
        .map((item) => item.id)
    )
    expect(second).toMatchObject({ page: 2, pageCount: 2 })
  })

  test('no images: empty page', async () => {
    const { client } = galleryApi([])
    const result = await loadGalleryPage(client, 1)
    expect(result).toEqual({ items: [], page: 1, pageCount: 1, total: 0 })
  })

  test('passes person_id filter when requested', async () => {
    const { client, calls } = galleryApi(makeItems(2))
    await loadGalleryPage(client, 1, 'person-1')
    expect(calls[0].query.get('person_id')).toBe('person-1')
  })

  test('marks items with empty or invalid image URLs as image_error', async () => {
    const rows = makeItems(2)
    rows[1].image_url = ''
    const { client } = galleryApi(rows)
    const result = await loadGalleryPage(client, 1)
    expect(result.items[0].image_error).toBe(false)
    expect(result.items[1].image_error).toBe(true)
    expect(result.items[1].image_url).toBe('')
  })

  test('proxies relative storage paths via /api/avatar', async () => {
    const rows = makeItems(1)
    rows[0].image_url = 'a b.png'
    const { client } = galleryApi(rows)
    const result = await loadGalleryPage(client, 1)
    expect(result.items[0].storage_path).toBe('a b.png')
    expect(result.items[0].image_url).toBe('/api/avatar?path=a%20b.png')
  })
})

describe('deleteGalleryItem', () => {
  const item = { id: 'g1', image_url: '', storage_path: 'a/b.jpg' }

  test('deletes the item via DELETE /gallery/:id', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { ok: true }
    }))
    await expect(deleteGalleryItem(client, item)).resolves.toEqual({
      fileRemoved: true
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('DELETE')
    expect(calls[0].path).toBe('/gallery/g1')
  })

  test('403/404 throws GalleryItemNotDeletedError', async () => {
    const { client } = fakeApiClient(() => ({
      status: 403,
      body: { error: 'Forbidden', code: 'GALLERY_NOT_DELETED' }
    }))
    await expect(deleteGalleryItem(client, item)).rejects.toBeInstanceOf(
      GalleryItemNotDeletedError
    )
  })

  test('a server error is rethrown', async () => {
    const { client } = fakeApiClient(() => ({
      status: 500,
      body: { error: 'boom' }
    }))
    await expect(deleteGalleryItem(client, item)).rejects.toMatchObject({
      message: 'boom'
    })
  })
})

describe('saveGalleryItem', () => {
  const fields = { title: 'Giỗ tổ', description: null, event_date: null }
  const initialData = {
    id: 'g1',
    image_url: 'old.jpg',
    storage_path: 'old.jpg'
  }

  test('updates an existing item via PUT /gallery/:id', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 200,
      body: { ok: true }
    }))
    const id = await saveGalleryItem(client, {
      initialData,
      fields,
      imagePath: 'https://cdn.test/new.jpg',
      personIds: ['p1'],
      updateTags: true
    })
    expect(id).toBe('g1')
    expect(calls[0].method).toBe('PUT')
    expect(calls[0].path).toBe('/gallery/g1')
    expect(calls[0].body).toMatchObject({
      ...fields,
      image_url: 'https://cdn.test/new.jpg',
      person_ids: ['p1'],
      has_person_ids: true
    })
  })

  test('creates a new item via POST /gallery and returns its id', async () => {
    const { client, calls } = fakeApiClient(() => ({
      status: 201,
      body: { data: { id: 'new-1' } }
    }))
    const id = await saveGalleryItem(client, {
      fields,
      imagePath: 'https://cdn.test/new.jpg',
      personIds: ['p1']
    })
    expect(id).toBe('new-1')
    expect(calls[0].method).toBe('POST')
    expect(calls[0].path).toBe('/gallery')
  })

  test('403/404 update throws GalleryItemNotUpdatedError', async () => {
    const { client } = fakeApiClient(() => ({
      status: 404,
      body: { error: 'Not found', code: 'GALLERY_NOT_UPDATED' }
    }))
    await expect(
      saveGalleryItem(client, {
        initialData,
        fields,
        imagePath: 'https://cdn.test/new.jpg'
      })
    ).rejects.toBeInstanceOf(GalleryItemNotUpdatedError)
  })

  test('500 update rethrows error', async () => {
    const { client } = fakeApiClient(() => ({
      status: 500,
      body: { error: 'db down' }
    }))
    await expect(
      saveGalleryItem(client, {
        initialData,
        fields,
        imagePath: 'https://cdn.test/new.jpg'
      })
    ).rejects.toMatchObject({ message: 'db down' })
  })
})

describe('shouldResignGallery', () => {
  const signedAt = 1_000_000
  const minutes = (n: number) => signedAt + n * 60 * 1000

  test('re-signs once the URLs are 55 minutes old', () => {
    expect(
      shouldResignGallery({
        signedAt,
        now: minutes(54),
        alreadyResigned: false
      })
    ).toBe(false)
    expect(
      shouldResignGallery({
        signedAt,
        now: minutes(55),
        alreadyResigned: false
      })
    ).toBe(true)
  })

  test('re-signs when an image fails after its URL could have expired', () => {
    expect(
      shouldResignGallery({
        signedAt,
        now: minutes(2),
        alreadyResigned: false,
        imageFailed: true
      })
    ).toBe(true)
  })

  test('ignores a fresh URL that fails, so a broken image does not loop', () => {
    expect(
      shouldResignGallery({
        signedAt,
        now: signedAt + 5000,
        alreadyResigned: false,
        imageFailed: true
      })
    ).toBe(false)
  })

  test('never re-signs twice for the same signing', () => {
    expect(
      shouldResignGallery({
        signedAt,
        now: minutes(90),
        alreadyResigned: true,
        imageFailed: true
      })
    ).toBe(false)
  })
})
