'use client'

import { useState } from 'react'
import { useGetNotebookConfigQuery, useListNotebooksQuery } from '../../store/api.ts'
import { ErrorState, SkeletonPage } from '../ui/Skeleton.tsx'
import NotebookList from './NotebookList.tsx'

// The notebook workspace: the author's notebooks, and the editor for the one that is open (?open=<id>).
export default function NotebooksPage() {
  const [showAll, setShowAll] = useState(false)
  const configQuery = useGetNotebookConfigQuery()
  const listQuery = useListNotebooksQuery({ all: showAll })

  const config = configQuery.data
  const list = listQuery.data

  if (configQuery.isLoading || (listQuery.isLoading && !list)) return <SkeletonPage label="Loading your notebooks" />
  if (!config || !list) {
    const failed = !config ? configQuery : listQuery
    const message = (failed.error && 'message' in failed.error ? failed.error.message : undefined) ?? 'Notebooks are unavailable.'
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

  return (
    <NotebookList
      notebooks={list.notebooks}
      canSeeAll={list.canSeeAll || config.isAdmin}
      showAll={showAll}
      onToggleAll={setShowAll}
      onOpen={() => undefined}
      onNew={() => undefined}
    />
  )
}
