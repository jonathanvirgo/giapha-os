import { Suspense } from 'react'

import KinshipFinder from '@/components/KinshipFinder'
import { AvatarUrlProvider } from '@/context/AvatarUrlContext'
import { getApiClient, getProfile } from '@/lib/api/server'
import { getServerTranslations } from '@/lib/i18n/server'
import { NO_SIGNED_AVATAR_URLS } from '@/utils/avatar'
import { signAvatarUrls } from '@/utils/avatarSigning'

export async function generateMetadata() {
  const { t } = await getServerTranslations()
  return { title: t('kinshipPageTitle') }
}

export default async function KinshipPage() {
  const [{ t }, api, profile] = await Promise.all([
    getServerTranslations(),
    getApiClient(),
    getProfile()
  ])
  if (!profile?.is_active) return null

  const [persons, relationships] = await Promise.all([
    api.listPersons({ order: 'birth_year' }),
    api.listRelationships()
  ])

  const signedAvatarUrls = profile?.is_active
    ? await signAvatarUrls(api, persons ?? [])
    : NO_SIGNED_AVATAR_URLS

  return (
    <div className='relative flex w-full flex-1 flex-col pb-12'>
      <div className='relative z-20 mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 lg:px-8'>
        <h1 className='title'>{t('kinshipPageTitle')}</h1>
        <p className='mt-1 text-sm text-stone-500'>
          {t('kinshipPageDescription')}
        </p>
      </div>

      <main className='mx-auto w-full max-w-3xl flex-1 px-4 sm:px-6 lg:px-8'>
        <Suspense fallback={null}>
          <AvatarUrlProvider signedUrls={signedAvatarUrls}>
            <KinshipFinder
              persons={persons ?? []}
              relationships={relationships ?? []}
            />
          </AvatarUrlProvider>
        </Suspense>
      </main>
    </div>
  )
}
