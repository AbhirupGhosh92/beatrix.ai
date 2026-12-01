'use client'

import { FilePlus, PenLine, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { NotebookSummary } from '../../lib/notebookResponses.ts'
import { useDeleteNotebookMutation } from '../../store/api.ts'

interface Props {
  notebooks: NotebookSummary[]
  /** The caller may list every author's notebooks (admin). */
  canSeeAll: boolean
  showAll: boolean
  onToggleAll: (all: boolean) => void
  onOpen: (id: string) => void
  onNew: () => void
}

export default function NotebookList({ notebooks, canSeeAll, showAll, onToggleAll, onOpen, onNew }: Props) {
  const [deleteNotebook, { isLoading: deleting }] = useDeleteNotebookMutation()
  const [confirming, setConfirming] = useState<string | null>(null)
  const sorted = [...notebooks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  const remove = async (id: string) => {
    try {
      await deleteNotebook(id).unwrap()
      setConfirming(null)
    } catch {
      // Already reported by the error snackbar.
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="button-primary flex items-center gap-2" onClick={onNew}>
          <FilePlus size={16} aria-hidden="true" /> New notebook
        </button>
        {canSeeAll && (
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="toggle" checked={showAll} onChange={(event) => onToggleAll(event.target.checked)} />
            <span className="text-meta-strong">Show notebooks of all authors</span>
          </label>
        )}
      </div>

      {sorted.length === 0 ? (
        <p className="text-muted">No notebooks yet. Start one with New notebook.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {sorted.map((nb) => (
            <li key={nb.id} className="surface rounded-box flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 truncate font-semibold">{nb.title || 'Untitled'}</p>
                  <span className="notebook-badge" data-status={nb.status}>
                    {nb.status === 'published' ? 'Published' : 'Draft'}
                  </span>
                </div>
                <p className="text-meta">
                  {nb.cellCount} {nb.cellCount === 1 ? 'cell' : 'cells'}, updated {nb.updatedAt ? new Date(nb.updatedAt).toLocaleString() : '-'}
                  {showAll && nb.authorEmail && <span className="break-all"> by {nb.authorEmail}</span>}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="button-secondary flex items-center gap-2" onClick={() => onOpen(nb.id)}>
                  <PenLine size={16} aria-hidden="true" /> Open
                </button>
                {confirming === nb.id ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-meta-strong">Delete this notebook?</span>
                    <button type="button" className="button-primary" disabled={deleting} onClick={() => void remove(nb.id)}>
                      Delete
                    </button>
                    <button type="button" className="button-secondary" onClick={() => setConfirming(null)}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button type="button" className="button-secondary flex items-center gap-2" onClick={() => setConfirming(nb.id)}>
                    <Trash2 size={16} aria-hidden="true" /> Delete
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
