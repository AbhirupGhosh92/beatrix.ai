'use client'

import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { useGetNotebookConfigQuery, useListNotebooksQuery } from '../../store/api.ts'
import { ErrorState, SkeletonPage } from '../ui/Skeleton.tsx'
import NotebookEditor from './NotebookEditor.tsx'
import NotebookList from './NotebookList.tsx'

/** `null` shows the list, `'new'` a blank notebook, anything else the notebook with that id. */
type Editing = string | 'new' | null

// The notebook workspace: the author's notebooks, and the editor for the one that is open (?open=<id>).
export default function NotebooksPage() {
  const initialId = useSearchParams().get('open')
  const [editing, setEditing] = useState<Editing>(initialId)
  // Changes only when a different notebook or "new" is opened, so saving a new notebook keeps the form.
  const [editorKey, setEditorKey] = useState<string>(initialId ?? 'new')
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

  if (editing) {
    return (
      <NotebookEditor
        key={editorKey}
        id={editing === 'new' ? null : editing}
        config={config}
        onOpen={(id) => setEditing(id)}
        onClose={() => setEditing(null)}
      />
    )
  }

  return (
    <NotebookList
      notebooks={list.notebooks}
      canSeeAll={list.canSeeAll || config.isAdmin}
      showAll={showAll}
      onToggleAll={setShowAll}
      onOpen={(id) => {
        setEditing(id)
        setEditorKey(id)
      }}
      onNew={() => {
        setEditing('new')
        setEditorKey('new')
      }}
    />
  )
}
