import { GiaphaApiClient } from './http'

let browserClient: GiaphaApiClient | null = null

/**
 * Browser client calls same-origin Next.js BFF proxy `/api/giapha/*`,
 * which attaches the HttpOnly `giapha_auth_token` cookie as a Bearer token
 * to the Unified Go API without ever exposing JWTs to browser JavaScript.
 */
export function createBrowserClient(): GiaphaApiClient {
  if (!browserClient) {
    browserClient = new GiaphaApiClient({ baseUrl: '/api/giapha' })
  }
  return browserClient
}

