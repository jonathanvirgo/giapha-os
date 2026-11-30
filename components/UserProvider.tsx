'use client'

import { createContext, ReactNode, useContext, useMemo } from 'react'

import { createBrowserClient } from '@/lib/api/browser'
import type { GiaphaApiClient } from '@/lib/api/http'
import type { AuthUser } from '@/lib/api/types'
import { Profile } from '@/types'

interface UserState {
  user: AuthUser | null
  profile: Profile | null
  isAdmin: boolean
  isEditor: boolean
  api: GiaphaApiClient
}

const UserContext = createContext<UserState | undefined>(undefined)

export function UserProvider({
  children,
  user,
  profile
}: {
  children: ReactNode
  user: AuthUser | null
  profile: Profile | null
}) {
  const api = useMemo(() => createBrowserClient(), [])
  const isActive = profile?.is_active === true
  const isAdmin = isActive && profile?.role === 'admin'
  const isEditor = isActive && (profile?.role === 'editor' || isAdmin)

  const value = useMemo(
    () => ({ user, profile, isAdmin, isEditor, api }),
    [user, profile, isAdmin, isEditor, api]
  )

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>
}

export function useUser() {
  const context = useContext(UserContext)
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider')
  }
  return context
}
