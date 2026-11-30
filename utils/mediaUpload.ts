import { createBrowserClient } from '@/lib/api/browser'
import { validateImageFile } from '@/utils/imageUpload'

export class InvalidImageError extends Error {
  constructor(readonly reason: 'too-large' | 'unsupported-type') {
    super(`Invalid image: ${reason}`)
    this.name = 'InvalidImageError'
  }
}

export async function uploadGalleryImage(
  file: File
): Promise<{ path: string | null; error: Error | null }> {
  try {
    const validation = await validateImageFile(file)
    if (!validation.ok) throw new InvalidImageError(validation.reason)

    const api = createBrowserClient()
    const fileName = `${Date.now()}-${Math.random().toString(36).substring(2, 15)}.${validation.extension}`
    const res = await api.uploadGalleryImage(file, fileName)
    return { path: res.url, error: null }
  } catch (error) {
    console.error('Error uploading image:', error)
    return { path: null, error: error as Error }
  }
}

