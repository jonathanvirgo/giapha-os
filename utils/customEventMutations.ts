import type { GiaphaApiClient } from '@/lib/api/http'
import { ApiError } from '@/lib/api/types'
import type {
  CustomEventRecord,
  CustomEventRecurrence
} from '@/utils/eventHelpers'
import { checkTextLength, MAX_NAME, MAX_NOTE } from '@/utils/limits'

export function canEditCustomEvent(
  event: Pick<CustomEventRecord, 'created_by'>,
  userId: string | null | undefined,
  isAdmin: boolean
): boolean {
  if (isAdmin) return true
  return Boolean(userId) && event.created_by === userId
}

export class CustomEventNotAllowedError extends Error {
  constructor() {
    super('Custom event not changed')
    this.name = 'CustomEventNotAllowedError'
  }
}

export interface CustomEventPayload {
  name: string
  event_date: string
  location: string | null
  content: string | null
  recurrence?: CustomEventRecurrence
}

export async function saveCustomEvent(
  api: GiaphaApiClient,
  payload: CustomEventPayload,
  eventId?: string
): Promise<void> {
  checkTextLength('eventName', payload.name, MAX_NAME)
  checkTextLength('location', payload.location, MAX_NOTE)
  checkTextLength('details', payload.content, MAX_NOTE)

  if (!eventId) {
    await api.createEvent(payload)
    return
  }

  try {
    await api.updateEvent(eventId, payload)
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 403 ||
        err.status === 404 ||
        err.code === 'EVENT_NOT_ALLOWED')
    ) {
      throw new CustomEventNotAllowedError()
    }
    throw err
  }
}

export async function deleteCustomEvent(
  api: GiaphaApiClient,
  eventId: string
): Promise<void> {
  try {
    await api.deleteEvent(eventId)
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 403 ||
        err.status === 404 ||
        err.code === 'EVENT_NOT_ALLOWED')
    ) {
      throw new CustomEventNotAllowedError()
    }
    throw err
  }
}
