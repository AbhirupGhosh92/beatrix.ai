'use client'

import { useState } from 'react'
import { writeSyncRecord } from '../../lib/jupyterSyncDecision.ts'
import { useCreateNotebookMutation, useGetJupyterStatusQuery } from '../../store/api.ts'
import CharCounter from '../blog/CharCounter.tsx'
import { useOpenInJupyter } from './JupyterPanel.tsx'

interface Props {
  maxTitleLength: number
  /** Called with the new notebook's id; the page opens it read-only. */
  onCreated: (id: string) => void
  onCancel: () => void
}

// Asks for a title, creates a blank stored notebook and, when the local JupyterLab hand-off is
// available, continues with Open in JupyterLab; otherwise the notebook opens read-only with Import.
export default function NewNotebookDialog({ maxTitleLength, onCreated, onCancel }: Props) {
  const [title, setTitle] = useState('')
  const [createNotebook, { isLoading: creating }] = useCreateNotebookMutation()
  const jupyter = useGetJupyterStatusQuery()
  const available = jupyter.data?.available === true
  const { open, opening } = useOpenInJupyter(jupyter.data?.url ?? '', (id, modified, version) => writeSyncRecord(id, { lastModified: modified, version }))
  const length = Array.from(title).length
  const invalid = title.trim() === '' || length > maxTitleLength

  const submit = async () => {
    const made: { id: string | null } = { id: null }
    const make = async () => {
      const created = await createNotebook({ title: title.trim() }).unwrap()
      made.id = created.id
      return { id: created.id, version: created.version }
    }
    try {
      if (available) await open(make)
      else await make()
    } catch {
      // Already reported by the error snackbar.
    }
    if (made.id) onCreated(made.id)
  }

  return (
    <section className="surface rounded-box flex flex-col gap-3 p-4" aria-label="New notebook">
      <h2 className="font-semibold">New notebook</h2>
      <label className="flex flex-col gap-1">
        <span className="text-meta-strong">Title</span>
        <input className="input input-bordered w-full" value={title} autoFocus onChange={(event) => setTitle(event.target.value)} />
        <CharCounter label="Title length" count={length} max={maxTitleLength} />
      </label>
      <p className="text-meta">
        {available ? 'The notebook is created on the site and opened in your JupyterLab.' : 'The notebook is created empty. Import a .ipynb file to fill it.'}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button-primary" disabled={creating || opening || invalid} onClick={() => void submit()}>
          {available ? 'Create and open in JupyterLab' : 'Create'}
        </button>
        <button type="button" className="button-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  )
}
