import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import config from '@/app/config'
import { createApprovalToken } from '@/utils/approval'
import type {
  FakeApiRequest,
  FakeApiResponse
} from '@/utils/testing/fakeApiClient'
import { mockApiServer } from '@/utils/testing/mockApiServer'

let responseOverride: FakeApiResponse | null = null
let status:
  | 'pending'
  | 'approved'
  | 'processed'
  | 'revoked'
  | 'expired'
  | 'invalid'
  | 'not_found' = 'pending'
let email: string | null = 'new@example.com'

function respond(req: FakeApiRequest): FakeApiResponse {
  if (responseOverride) return responseOverride
  if (req.method === 'GET' && req.path.startsWith('/approval/')) {
    return { status: 200, body: { status, email } }
  }
  if (req.method === 'POST' && req.path.startsWith('/approval/')) {
    if (status === 'pending') {
      status = 'processed'
      return { status: 200, body: { status: 'approved', email } }
    }
    return { status: 200, body: { status, email } }
  }
  throw new Error(`Unexpected call ${req.method} ${req.path}`)
}

const { GET, POST } = await import('./route')

const token = createApprovalToken()

function post() {
  return POST(
    new Request(`https://tree.example.com/api/admin/approve/${token}`, {
      method: 'POST'
    }),
    { params: Promise.resolve({ token }) }
  )
}

function get(cookie?: string) {
  return GET(
    new Request(`https://tree.example.com/api/admin/approve/${token}`, {
      headers: cookie ? { cookie } : {}
    }),
    { params: Promise.resolve({ token }) }
  )
}

function postWithCookie(cookie: string) {
  return POST(
    new Request(`https://tree.example.com/api/admin/approve/${token}`, {
      method: 'POST',
      headers: { cookie }
    }),
    { params: Promise.resolve({ token }) }
  )
}

async function title(response: Response) {
  return (await response.text()).match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]
}

let consoleError: ReturnType<typeof spyOn>

beforeEach(() => {
  mockApiServer.reset()
  mockApiServer.handler = respond
  status = 'pending'
  email = 'new@example.com'
  responseOverride = null
  consoleError = spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  consoleError.mockRestore()
})

describe('POST /api/admin/approve/[token]', () => {
  test('the page title uses the configured site name', async () => {
    const siteName = config.siteName
    config.siteName = 'Họ Nguyễn <Hà Nội>'
    try {
      const html = await (await post()).text()
      expect(html).toContain('<title>Họ Nguyễn &lt;Hà Nội&gt; - ')
      expect(html).not.toContain('Gia Phả OS')
    } finally {
      config.siteName = siteName
    }
  })

  test('approves via Go API endpoint with the token', async () => {
    const response = await post()

    expect(response.status).toBe(200)
    expect(await title(response)).toBe('Duyệt thành công')
    expect(mockApiServer.calls).toHaveLength(1)
    expect(mockApiServer.calls[0].method).toBe('POST')
    expect(mockApiServer.calls[0].path).toBe(
      `/approval/${encodeURIComponent(token)}`
    )
  })

  test('the success page shows the escaped email', async () => {
    email = 'a<b>@example.com'

    const html = await (await post()).text()

    expect(html).toContain('<strong>a&lt;b&gt;@example.com</strong>')
  })

  test('a processed link reports it was already processed', async () => {
    status = 'processed'

    const response = await post()

    expect(response.status).toBe(200)
    expect(await title(response)).toBe('Đã xử lý')
  })

  test('a revoked link returns 410', async () => {
    status = 'revoked'

    const response = await post()

    expect(response.status).toBe(410)
    expect(await title(response)).toBe('Yêu cầu đã bị thu hồi')
  })

  test('the revoked page is in English for an English locale', async () => {
    status = 'revoked'

    const response = await postWithCookie('locale=en')

    expect(response.status).toBe(410)
    expect(await title(response)).toBe('Request revoked')
  })

  test('an expired or invalid link returns 404', async () => {
    status = 'expired'
    const expired = await post()
    expect(expired.status).toBe(404)
    expect(await title(expired)).toBe('Liên kết không hợp lệ')

    status = 'invalid'
    expect((await post()).status).toBe(404)
  })

  test('a malformed token never reaches the API', async () => {
    const response = await POST(
      new Request('https://tree.example.com/api/admin/approve/short', {
        method: 'POST'
      }),
      { params: Promise.resolve({ token: 'short' }) }
    )

    expect(response.status).toBe(404)
    expect(mockApiServer.calls).toHaveLength(0)
  })

  test('a missing user returns 404', async () => {
    status = 'not_found'

    const response = await post()

    expect(response.status).toBe(404)
    expect(await title(response)).toBe('Không tìm thấy tài khoản')
  })

  test('a backend error shows the failure page', async () => {
    responseOverride = { status: 500, body: { error: 'network down' } }

    const response = await post()

    expect(response.status).toBe(500)
    expect(await title(response)).toBe('Duyệt thất bại')
  })

  test('an unknown answer is treated as a failure', async () => {
    responseOverride = { status: 200, body: { status: 'something-else' } }

    expect((await post()).status).toBe(500)
  })

  test('cross-origin POST is rejected with 403', async () => {
    const response = await POST(
      new Request(`https://tree.example.com/api/admin/approve/${token}`, {
        method: 'POST',
        headers: { origin: 'https://evil.example' }
      }),
      { params: Promise.resolve({ token }) }
    )

    expect(response.status).toBe(403)
    expect(mockApiServer.calls).toHaveLength(0)
  })
})

describe('GET /api/admin/approve/[token]', () => {
  test('an open link shows the confirm button', async () => {
    const response = await get()

    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<form method="post">')
  })

  test('a revoked link says so and offers no confirm button', async () => {
    status = 'revoked'

    const response = await get('locale=en')
    const html = await response.text()

    expect(response.status).toBe(410)
    expect(html).toContain('Request revoked')
    expect(html).not.toContain('<form')
  })

  test('a link used for an active account reports it was processed', async () => {
    status = 'processed'

    const response = await get()

    expect(response.status).toBe(200)
    expect(await title(response)).toBe('Đã xử lý')
  })
})
