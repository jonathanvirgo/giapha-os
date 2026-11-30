'use client'

import { useEffect, useState } from 'react'

import { createBrowserClient } from '@/lib/api/browser'
import type { GiaphaApiClient } from '@/lib/api/http'
import { Person } from '@/types'

export async function loadAllPersons(api: GiaphaApiClient) {
  try {
    const data = await api.listPersons({ order: 'birth_year' })
    return { data, error: null }
  } catch (err) {
    return {
      data: [] as Person[],
      error: { message: err instanceof Error ? err.message : String(err) }
    }
  }
}

export function useAllPersons() {
  const [state, setState] = useState<{
    persons: Person[]
    error: string | null
    loading: boolean
  }>({ persons: [], error: null, loading: true })

  useEffect(() => {
    let cancelled = false
    loadAllPersons(createBrowserClient()).then(({ data, error }) => {
      if (cancelled) return
      setState(
        error
          ? { persons: [], error: error.message, loading: false }
          : { persons: data, error: null, loading: false }
      )
    })
    return () => {
      cancelled = true
    }
  }, [])

  return state
}
