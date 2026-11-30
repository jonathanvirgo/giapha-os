'use client'

import { LogOut } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { useI18n } from '@/lib/i18n/useI18n'
import { memberSearchCache } from '@/utils/memberSearchCache'

export default function LogoutButton() {
  const router = useRouter()
  const { t } = useI18n()
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleLogout = async () => {
    setIsLoggingOut(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' })
      if (!res.ok) throw new Error('Logout failed')
      memberSearchCache.clear()
      router.push('/login')
      router.refresh()
    } catch (err) {
      console.error('Sign out failed:', err)
      setError(t('logoutFailed'))
      setIsLoggingOut(false)
    }
  }

  return (
    <>
      <button
        onClick={handleLogout}
        disabled={isLoggingOut}
        className='flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-stone-700 transition-colors hover:bg-rose-50 hover:text-rose-700'>
        <LogOut className='size-4' />
        {isLoggingOut ? t('processing') : t('logout')}
      </button>
      {error && (
        <p role='alert' className='px-4 pb-2 text-sm text-rose-600'>
          {error}
        </p>
      )}
    </>
  )
}
