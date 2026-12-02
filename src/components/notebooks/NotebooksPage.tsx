'use client'

import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { useGetNotebookConfigQuery, useListNotebooksQuery } from '../../store/api.ts'
import { ErrorState, SkeletonPage } from '../ui/Skeleton.tsx'
import ImportPanel from './ImportPanel.tsx'
import NewNotebookDialog from './NewNotebookDialog.tsx'
import NotebookList from './NotebookList.tsx'
import NotebookView from './NotebookView.tsx'

/** `null` shows the list, `'import'` the import panel, `'new'` the title dialog, anything else the notebook with that id. */
type Showing = string | 'import' | 'new' | null

// The notebook workspace: the author's notebooks, import, and the read-only view of the one that is
// open (?open=<id> deep link).
export default function NotebooksPage() {
  // Seeds local state only, so opening and closing keep working without a navigation.
  const initialId = useSearchParams().get('open')
  const [showing, setShowing] = useState<Showing>(initialId)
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

  if (showing === 'import') {
    return (
      <ImportPanel
        target={{ kind: 'new' }}
        maxImportBytes={config.maxImportBytes}
        maxTitleLength={config.maxTitleLength}
        onOpen={(notebook) => setShowing(notebook.id)}
        onCancel={() => setShowing(null)}
      />
    )
  }

  if (showing === 'new') {
    return <NewNotebookDialog maxTitleLength={config.maxTitleLength} onCreated={setShowing} onCancel={() => setShowing(null)} />
  }

  if (showing) return <NotebookView key={showing} id={showing} config={config} onClose={() => setShowing(null)} />

  return (
    <NotebookList
      notebooks={list.notebooks}
      canSeeAll={list.canSeeAll || config.isAdmin}
      showAll={showAll}
      onToggleAll={setShowAll}
      onOpen={setShowing}
      onImport={() => setShowing('import')}
      onNew={() => setShowing('new')}
    />
  )
}
