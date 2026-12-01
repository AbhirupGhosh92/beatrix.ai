'use client'

import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { charCount } from '../../lib/notebookDoc.ts'
import type { NotebookStatus } from '../../lib/notebookResponses.ts'
import { usePublishNotebookMutation, useUnpublishNotebookMutation } from '../../store/api.ts'
import CharCounter from '../blog/CharCounter.tsx'

interface Props {
  id: string
  status: NotebookStatus
  initialDescription: string
  maxDescriptionLength: number
  /** The working copy differs from the saved one: publish would publish the older saved snapshot. */
  dirty: boolean
  /** Called with the stored status, description and version after a publish or unpublish. */
  onChanged: (status: NotebookStatus, description: string, version: number) => void
}

export default function PublishPanel({ id, status, initialDescription, maxDescriptionLength, dirty, onChanged }: Props) {
  const [publish, { isLoading: publishing }] = usePublishNotebookMutation()
  const [unpublish, { isLoading: unpublishing }] = useUnpublishNotebookMutation()
  const [description, setDescription] = useState(initialDescription)
  const chars = charCount(description)
  const tooLong = chars > maxDescriptionLength
  const busy = publishing || unpublishing
  const published = status === 'published'

  const doPublish = async () => {
    try {
      const saved = await publish({ id, description: description.trim() || undefined }).unwrap()
      setDescription(saved.description)
      onChanged(saved.status, saved.description, saved.version)
    } catch {
      // Already reported by the error snackbar.
    }
  }
  const doUnpublish = async () => {
    try {
      const saved = await unpublish(id).unwrap()
      onChanged(saved.status, saved.description, saved.version)
    } catch {
      // Already reported by the error snackbar.
    }
  }

  return (
    <section className="surface rounded-box flex flex-col gap-3 p-4" aria-label="Publish">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-meta-strong font-semibold">Publish</p>
        <span className="notebook-badge" data-status={status}>
          {published ? 'Published' : 'Draft'}
        </span>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-meta-strong">Description (shown in the public list; leave empty to use the first text cell)</span>
        <textarea className="textarea textarea-bordered w-full" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} />
        <CharCounter label="Description length" count={chars} max={maxDescriptionLength} />
      </label>
      <p className="text-meta">The public page shows the last published snapshot. Later edits stay private until you publish again.</p>
      {dirty && <p className="text-meta">Save your changes first: publishing uses the saved notebook.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button-primary" disabled={busy || dirty || tooLong} onClick={() => void doPublish()}>
          {published ? 'Publish again' : 'Publish'}
        </button>
        {published && (
          <>
            <button type="button" className="button-secondary" disabled={busy} onClick={() => void doUnpublish()}>
              Unpublish
            </button>
            <a href={`/notebook/${encodeURIComponent(id)}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 underline">
              View public page <ExternalLink size={14} aria-hidden="true" />
            </a>
          </>
        )}
      </div>
    </section>
  )
}
