import type { Metadata } from 'next'
import { Suspense } from 'react'

import { getDefaultRootId } from '@/app/actions/settings'
import MembersViews from '@/components/MembersViews'
import MemberDetailModal from '@/components/modal/MemberDetailModal'
import ViewToggle from '@/components/ViewToggle'
import { AvatarUrlProvider } from '@/context/AvatarUrlContext'
import { MemberListProvider } from '@/context/MemberListContext'
import { getApiClient, getProfile } from '@/lib/api/server'
import { getServerTranslations } from '@/lib/i18n/server'
import { NO_SIGNED_AVATAR_URLS } from '@/utils/avatar'
import { signAvatarUrls } from '@/utils/avatarSigning'
import { pickDefaultRootId } from '@/utils/treeRoot'
import { parseViewMode } from '@/utils/viewMode'

interface PageProps {
  searchParams: Promise<{ view?: string; rootId?: string; avatar?: string }>
}
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslations()

  return { title: t('familyTree') }
}

export default async function FamilyTreePage({ searchParams }: PageProps) {
  const { view, rootId, avatar } = await searchParams
  const initialView = view === undefined ? undefined : parseViewMode(view)
  const initialShowAvatar = avatar !== 'hide'

  const profile = await getProfile()
  const canEdit =
    profile?.is_active === true &&
    (profile.role === 'admin' || profile.role === 'editor')

  // If view is list, we only need persons, not relationships.
  // We fetch persons for all views to pass down as a prop if we want, or let components fetch.
  // Actually, to make transitions fast and avoid duplicate fetching across components,
  // we will fetch data here and pass it down as props.
  const api = await getApiClient()

  const [persons, relationships, initialDefaultRootId] = await Promise.all([
    api.listPersons({ order: 'birth_year' }),
    api.listRelationships(),
    rootId ? Promise.resolve(null) : getDefaultRootId()
  ])

  const signedAvatarUrls = profile?.is_active
    ? await signAvatarUrls(api, persons)
    : NO_SIGNED_AVATAR_URLS

  // Prepare map and roots for tree views
  const personsMap = new Map()
  persons.forEach((p) => personsMap.set(p.id, p))

  let finalRootId = rootId

  // Respect the configured family root before selecting a fallback root.
  if (!finalRootId || !personsMap.has(finalRootId)) {
    const defaultRootId = rootId
      ? await getDefaultRootId()
      : initialDefaultRootId
    if (defaultRootId && personsMap.has(defaultRootId)) {
      finalRootId = defaultRootId
    } else {
      finalRootId = pickDefaultRootId(persons, relationships)
    }
  }

  return (
    <Suspense fallback={null}>
      <AvatarUrlProvider signedUrls={signedAvatarUrls}>
        <MemberListProvider
          initialView={initialView}
          initialRootId={finalRootId}
          initialShowAvatar={initialShowAvatar}>
          <ViewToggle />
          <MembersViews
            persons={persons}
            relationships={relationships}
            canEdit={canEdit}
          />

          <MemberDetailModal />
        </MemberListProvider>
      </AvatarUrlProvider>
    </Suspense>
  )
}
