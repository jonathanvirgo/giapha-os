export interface AuthUser {
  id: string
  email: string
}

export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export interface ApiEnvelope<T> {
  success?: boolean
  data?: T
  error?: string
  message?: string
  code?: string
}

