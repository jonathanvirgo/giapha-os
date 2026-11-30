import { mock } from 'bun:test'

import type { AuthUser } from '@/lib/api/types'
import {
  getMessages,
  type TranslationKey,
  type TranslationValues
} from '@/lib/i18n/messages'
import type { Profile } from '@/types'

import {
  fakeApiClient,
  type FakeApiHandler,
  type FakeApiRequest
} from './fakeApiClient'

const vi = getMessages('vi')

const revalidatePath = mock((path: string) => {
  void path
})
const redirect = mock((path: string) => {
  throw new Error(`NEXT_REDIRECT ${path}`)
})

export interface MockApiServerState {
  isAdmin: boolean
  user: AuthUser | null
  profile: Partial<Profile> | null
  calls: FakeApiRequest[]
  apiClientRequests: number
  handler: FakeApiHandler
  revalidatePath: typeof revalidatePath
  redirect: typeof redirect
  reset: () => void
}

const defaultHandler: FakeApiHandler = () => ({ status: 200, body: {} })

export const mockApiServer: MockApiServerState = {
  isAdmin: false,
  user: null,
  profile: null,
  calls: [],
  apiClientRequests: 0,
  handler: defaultHandler,
  revalidatePath,
  redirect,
  reset() {
    this.isAdmin = false
    this.user = null
    this.profile = null
    this.calls = []
    this.apiClientRequests = 0
    this.handler = defaultHandler
    this.revalidatePath.mockClear()
    this.redirect.mockClear()
  }
}

function makeClient() {
  const { client } = fakeApiClient((req) => {
    mockApiServer.calls.push(req)
    return mockApiServer.handler(req)
  })
  return client
}

mock.module('@/lib/api/server', () => ({
  createPublicServerClient: () => makeClient(),
  createServerClient: async () => {
    mockApiServer.apiClientRequests++
    return makeClient()
  },
  getApiClient: async () => {
    mockApiServer.apiClientRequests++
    return makeClient()
  },
  getSession: async () =>
    mockApiServer.user && mockApiServer.profile
      ? { user: mockApiServer.user, profile: mockApiServer.profile as Profile }
      : null,
  getUser: async () => mockApiServer.user,
  getProfile: async () => (mockApiServer.profile as Profile | null) ?? null,
  getIsAdmin: async () => mockApiServer.isAdmin,
  getPersonById: async () => ({ person: null, error: null })
}))

mock.module('@/lib/i18n/server', () => ({
  getServerTranslations: async () => ({
    locale: 'vi',
    dictionary: vi,
    t: (key: TranslationKey, values?: TranslationValues) => {
      let text: string = vi[key]
      if (values) {
        for (const [k, v] of Object.entries(values)) {
          text = text.replace(`{${k}}`, String(v))
        }
      }
      return text
    }
  })
}))

mock.module('next/cache', () => ({ revalidatePath }))
mock.module('next/navigation', () => ({ redirect }))
