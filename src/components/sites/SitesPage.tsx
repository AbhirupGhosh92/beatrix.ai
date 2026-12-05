'use client'

import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { useGetSitesConfigQuery, useListSitesQuery } from '../../store/api.ts'
import { ErrorState, SkeletonPage } from '../ui/Skeleton.tsx'
import NewSiteForm from './NewSiteForm.tsx'
import SiteList from './SiteList.tsx'
import SiteView from './SiteView.tsx'

/** `null` shows the list, `'new'` the create form... a site name is reserved from being `new`, so it cannot clash. */
type Showing = string | 'new' | null

// The site workspace: the author's sites, the create form and the one that is open (?open=<name>).
export default function SitesPage() {
  const initial = useSearchParams().get('open')
  const [showing, setShowing] = useState<Showing>(initial)
  const [showAll, setShowAll] = useState(false)
  const configQuery = useGetSitesConfigQuery()
  const listQuery = useListSitesQuery({ all: showAll })
  const config = configQuery.data
  const list = listQuery.data

  if (configQuery.isLoading || (listQuery.isLoading && !list)) return <SkeletonPage label="Loading your sites" />
  if (!config || !list) {
    const failed = !config ? configQuery : listQuery
    const message = (failed.error && 'message' in failed.error ? failed.error.message : undefined) ?? 'Sites are unavailable.'
    return (
      <ErrorState
        message={message}
        onRetry={() => {
          if (!config) void configQuery.refetch()
          if (!list) void listQuery.refetch()
        }}
      />
    )
  }

  if (showing === 'new') return <NewSiteForm config={config} onCreated={setShowing} onCancel={() => setShowing(null)} />
  if (showing) return <SiteView key={showing} name={showing} config={config} onClose={() => setShowing(null)} />

  return (
    <SiteList
      sites={list.sites}
      canSeeAll={list.canSeeAll || config.isAdmin}
      showAll={showAll}
      onToggleAll={setShowAll}
      onOpen={setShowing}
      onNew={() => setShowing('new')}
    />
  )
}
