'use client'

import { ExternalLink } from 'lucide-react'
import type { NotebookStatus } from '../../lib/notebookResponses.ts'
import { usePublishNotebookMutation, useUnpublishNotebookMutation } from '../../store/api.ts'

interface Props {
  id: string
  status: NotebookStatus
  /** The description to publish with (empty: the server uses the first text cell). */
  description: string
  maxDescriptionLength: number
  /** The editor holds unsaved changes: publishing copies the saved draft, so Publish waits for Save. */
  dirty?: boolean
  /** Called with the stored status, description and version after a publish or unpublish. */
  onChanged: (status: NotebookStatus, description: string, version: number) => void
}

export default function PublishPanel({ id, status, description, maxDescriptionLength, dirty = false, onChanged }: Props) {
  const [publish, { isLoading: publishing }] = usePublishNotebookMutation()
  const [unpublish, { isLoading: unpublishing }] = useUnpublishNotebookMutation()
  const chars = Array.from(description).length
  const tooLong = chars > maxDescriptionLength
  const busy = publishing || unpublishing
  const published = status === 'published'

  const doPublish = async () => {
    try {
      const saved = await publish({ id, description: description.trim() || undefined }).unwrap()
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
      <p className="text-meta">Publishing uses the stored notebook. The public page shows the last published snapshot: replacing the content or renaming stays private until you publish again.</p>
      {dirty && <p className="text-meta">Save your changes before publishing: publishing uses the saved notebook.</p>}
      {tooLong && <p className="text-error">The description is over the limit.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button-primary" disabled={busy || tooLong || dirty} onClick={() => void doPublish()}>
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
