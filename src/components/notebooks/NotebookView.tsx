'use client'

import { ArrowLeft, Download, FileUp, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { NotebookEditorConfig } from '../../data/notebookConfig.ts'
import type { NotebookStatus, StoredNotebook } from '../../lib/notebookResponses.ts'
import type { ApiError } from '../../store/api.ts'
import { notebookExportUrl, useDeleteNotebookMutation, useGetNotebookQuery, useSaveNotebookMutation } from '../../store/api.ts'
import CharCounter from '../blog/CharCounter.tsx'
import { ErrorState, SkeletonPage } from '../ui/Skeleton.tsx'
import JupyterPanel from './JupyterPanel.tsx'
import ImportPanel from './ImportPanel.tsx'
import NotebookContent from './NotebookContent.tsx'
import PublishPanel from './PublishPanel.tsx'

interface Props {
  id: string
  config: NotebookEditorConfig
  onClose: () => void
}

const count = (text: string) => Array.from(text).length

interface BodyProps {
  data: StoredNotebook
  config: NotebookEditorConfig
  version: number
  onVersion: (version: number) => void
  onReplace: () => void
  onReload: () => void
  refreshVersion: () => Promise<number>
  onClose: () => void
}

// Everything but the replace panel; keyed by the stored version so a reload resets the form.
function NotebookBody({ data, config, version, onVersion, onReplace, onReload, refreshVersion, onClose }: BodyProps) {
  const [saveNotebook, { isLoading: renaming }] = useSaveNotebookMutation()
  const [deleteNotebook, { isLoading: deleting }] = useDeleteNotebookMutation()
  const [title, setTitle] = useState(data.title)
  const [description, setDescription] = useState(data.description)
  const [status, setStatus] = useState<NotebookStatus>(data.status)
  const [conflict, setConflict] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const legacy = data.legacy === true
  const unreadable = data.unreadable === true || (!legacy && !data.notebook)

  const titleLength = count(title)
  const descLength = count(description)
  const invalid = title.trim() === '' || titleLength > config.maxTitleLength || descLength > config.maxDescriptionLength
  const unchanged = title === data.title && description === data.description

  const rename = async () => {
    setConflict(false)
    try {
      const saved = await saveNotebook({ id: data.id, title: title.trim(), description: description.trim(), version }).unwrap()
      onVersion(saved.notebook.version)
    } catch (err) {
      if ((err as ApiError | undefined)?.status === 409) setConflict(true)
    }
  }

  const remove = async () => {
    try {
      await deleteNotebook(data.id).unwrap()
      onClose()
    } catch {
      // Already reported by the error snackbar.
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="button-secondary flex items-center gap-2" onClick={onClose}>
          <ArrowLeft size={16} aria-hidden="true" /> All notebooks
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <span className="notebook-badge" data-status={status}>
            {status === 'published' ? (legacy ? 'Published (old format, not shown publicly)' : 'Published') : 'Draft'}
          </span>
          {legacy && (
            <span className="notebook-badge" data-status="legacy">
              Old format
            </span>
          )}
        </div>
      </div>

      <section className="surface rounded-box flex flex-col gap-3 p-4" aria-label="Title and description">
        <label className="flex flex-col gap-1">
          <span className="text-meta-strong">Title</span>
          <input className="input input-bordered w-full" value={title} onChange={(event) => setTitle(event.target.value)} />
          <CharCounter label="Title length" count={titleLength} max={config.maxTitleLength} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-meta-strong">Description (shown in the public list; leave empty to use the first text cell)</span>
          <textarea className="textarea textarea-bordered w-full" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} />
          <CharCounter label="Description length" count={descLength} max={config.maxDescriptionLength} />
        </label>
        {conflict && (
          <p className="text-error" role="alert">
            This notebook changed since you opened it. Reload it to continue.{' '}
            <button type="button" className="button-secondary" onClick={onReload}>
              Reload
            </button>
          </p>
        )}
        <div>
          <button type="button" className="button-primary" disabled={renaming || invalid || unchanged} onClick={() => void rename()}>
            Save title and description
          </button>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button-secondary flex items-center gap-2" onClick={onReplace}>
          <FileUp size={16} aria-hidden="true" /> Replace by importing a newer file
        </button>
        {!legacy && !unreadable && (
          <a href={notebookExportUrl(data.id)} download className="button-secondary flex items-center gap-2">
            <Download size={16} aria-hidden="true" /> Export .ipynb
          </a>
        )}
        {confirming ? (
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-meta-strong">Delete this notebook?</span>
            <button type="button" className="button-primary" disabled={deleting} onClick={() => void remove()}>
              Delete
            </button>
            <button type="button" className="button-secondary" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" className="button-secondary flex items-center gap-2" onClick={() => setConfirming(true)}>
            <Trash2 size={16} aria-hidden="true" /> Delete
          </button>
        )}
      </div>

      {legacy || unreadable ? (
        <div className="surface rounded-box p-4" role="status">
          <p className="font-semibold">{legacy ? 'Old format' : 'Content unavailable'}</p>
          <p className="text-meta">
            {legacy
              ? 'This notebook was created with an earlier version of the editor and cannot be shown. Import a .ipynb file to replace its content, or delete it.'
              : 'The stored content of this notebook cannot be read. Import a .ipynb file to replace its content, or delete it.'}
          </p>
        </div>
      ) : (
        <>
          <JupyterPanel id={data.id} siteVersion={version} refreshVersion={refreshVersion} />
          <PublishPanel
            id={data.id}
            status={status}
            description={description}
            maxDescriptionLength={config.maxDescriptionLength}
            onChanged={(next, _description, nextVersion) => {
              setStatus(next)
              onVersion(nextVersion)
            }}
          />
          {data.notebook && (
            <section aria-label="Notebook content">
              <NotebookContent notebook={data.notebook} showRunInfo />
            </section>
          )}
        </>
      )}
    </div>
  )
}

// One notebook, read-only: no cell editing and no running. Rename, replace by import, export,
// publish and delete.
export default function NotebookView({ id, config, onClose }: Props) {
  const query = useGetNotebookQuery(id)
  const [replacing, setReplacing] = useState(false)
  // The version after a publish or rename in this session (the cached notebook is not refetched by publish).
  const [live, setLive] = useState<{ base: number; version: number } | null>(null)
  const data = query.data

  if (query.isLoading && !data) return <SkeletonPage label="Loading the notebook" />
  if (!data) {
    const message = (query.error && 'message' in query.error ? query.error.message : undefined) ?? 'This notebook is unavailable.'
    return (
      <div className="flex flex-col gap-4">
        <div>
          <button type="button" className="button-secondary flex items-center gap-2" onClick={onClose}>
            <ArrowLeft size={16} aria-hidden="true" /> All notebooks
          </button>
        </div>
        <ErrorState message={message} onRetry={() => void query.refetch()} />
      </div>
    )
  }

  const version = live && live.base === data.version ? live.version : data.version

  if (replacing) {
    return (
      <ImportPanel
        target={{ kind: 'replace', id, version }}
        maxImportBytes={config.maxImportBytes}
        maxTitleLength={config.maxTitleLength}
        onOpen={() => setReplacing(false)}
        onCancel={() => setReplacing(false)}
        onReload={() => {
          setReplacing(false)
          setLive(null)
          void query.refetch()
        }}
      />
    )
  }

  return (
    <NotebookBody
      key={`${data.id}:${data.version}`}
      data={data}
      config={config}
      version={version}
      onVersion={(next) => setLive({ base: data.version, version: next })}
      onReplace={() => setReplacing(true)}
      onReload={() => {
        setLive(null)
        void query.refetch()
      }}
      refreshVersion={async () => {
        const fresh = await query.refetch()
        setLive(null)
        return fresh.data?.version ?? version
      }}
      onClose={onClose}
    />
  )
}
