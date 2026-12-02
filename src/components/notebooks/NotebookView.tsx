'use client'

import { ArrowLeft, Download, FileUp, Save, Trash2 } from 'lucide-react'
import { useEffect, useReducer, useState } from 'react'
import type { NotebookEditorConfig } from '../../data/notebookConfig.ts'
import { editorReducer, initialState, isDirty, toSavePayload } from '../../lib/notebookEditorState.ts'
import type { NotebookStatus, StoredNotebook } from '../../lib/notebookResponses.ts'
import type { ApiError } from '../../store/api.ts'
import { notebookExportUrl, useDeleteNotebookMutation, useGetNotebookQuery, useSaveNotebookMutation } from '../../store/api.ts'
import { ErrorState, SkeletonPage } from '../ui/Skeleton.tsx'
import ImportPanel from './ImportPanel.tsx'
import NotebookEditorBody from './NotebookEditorBody.tsx'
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
  onReplace: (version: number) => void
  onReload: () => void
  onClose: () => void
}

// The editor of one notebook. The working copy lives in the reducer; it is initialised once per mount
// (a refetch after a save never overwrites edits made since) and reset by remounting (Reload).
function NotebookBody({ data, config, onReplace, onReload, onClose }: BodyProps) {
  const [saveNotebook, { isLoading: saving }] = useSaveNotebookMutation()
  const [deleteNotebook, { isLoading: deleting }] = useDeleteNotebookMutation()
  const [state, dispatch] = useReducer(editorReducer, data, initialState)
  const [version, setVersion] = useState(data.version)
  const [status, setStatus] = useState<NotebookStatus>(data.status)
  const [conflict, setConflict] = useState(false)
  const [confirming, setConfirming] = useState<'delete' | 'replace' | 'leave' | null>(null)
  const legacy = data.legacy === true
  const unreadable = data.unreadable === true || (!legacy && !data.notebook)
  const editable = !legacy && !unreadable
  const dirty = isDirty(state)
  const { doc } = state

  // Unsaved edits: the browser asks before the tab is closed or reloaded.
  useEffect(() => {
    if (!dirty) return
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [dirty])

  const overLimit =
    count(doc.title) > config.maxTitleLength ||
    count(doc.description) > config.maxDescriptionLength ||
    doc.cells.length > config.maxCellsPerNotebook ||
    doc.cells.some((cell) => count(cell.source) > config.maxCellSourceLength)
  const invalid = doc.title.trim() === '' || overLimit

  const save = async () => {
    setConflict(false)
    try {
      const saved = await saveNotebook({ id: data.id, ...toSavePayload(state, version, editable) }).unwrap()
      dispatch({ type: 'markSaved', stored: saved.notebook })
      setVersion(saved.notebook.version)
    } catch (err) {
      // The error snackbar already told the user; a version conflict also offers Reload.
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

  const leave = () => {
    if (dirty) setConfirming('leave')
    else onClose()
  }
  const replace = () => {
    if (dirty) setConfirming('replace')
    else onReplace(version)
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="button-secondary flex items-center gap-2" onClick={leave}>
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
          {dirty && <span className="text-meta-strong">Unsaved changes</span>}
        </div>
      </div>

      {confirming === 'leave' && (
        <p className="surface rounded-box flex flex-wrap items-center gap-2 p-3" role="alert">
          <span className="text-meta-strong">You have unsaved changes. Leave without saving?</span>
          <button type="button" className="button-primary" onClick={onClose}>
            Leave
          </button>
          <button type="button" className="button-secondary" onClick={() => setConfirming(null)}>
            Stay
          </button>
        </p>
      )}

      {legacy || unreadable ? (
        <div className="surface rounded-box p-4" role="status">
          <p className="font-semibold">{legacy ? 'Old format' : 'Content unavailable'}</p>
          <p className="text-meta">
            {legacy
              ? 'This notebook was created with an earlier version of the editor and cannot be shown. Import a .ipynb file to replace its content, or delete it.'
              : 'The stored content of this notebook cannot be read. Import a .ipynb file to replace its content, or delete it.'}
          </p>
        </div>
      ) : null}

      <NotebookEditorBody notebookId={data.id} doc={doc} config={config} showCells={editable} disabled={saving} dispatch={dispatch} />

      {conflict && (
        <p className="text-error" role="alert">
          This notebook changed since you opened it. Reload it to continue (your unsaved edits are discarded).{' '}
          <button type="button" className="button-secondary" onClick={onReload}>
            Reload
          </button>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button-primary flex items-center gap-2" disabled={saving || invalid || !dirty} onClick={() => void save()}>
          <Save size={16} aria-hidden="true" /> {saving ? 'Saving...' : 'Save'}
        </button>
        <button type="button" className="button-secondary flex items-center gap-2" disabled={saving} onClick={replace}>
          <FileUp size={16} aria-hidden="true" /> Replace by importing a newer file
        </button>
        {editable && (
          <a href={notebookExportUrl(data.id)} download className="button-secondary flex items-center gap-2">
            <Download size={16} aria-hidden="true" /> Export .ipynb
          </a>
        )}
        {confirming === 'delete' ? (
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-meta-strong">Delete this notebook?</span>
            <button type="button" className="button-primary" disabled={deleting} onClick={() => void remove()}>
              Delete
            </button>
            <button type="button" className="button-secondary" onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" className="button-secondary flex items-center gap-2" onClick={() => setConfirming('delete')}>
            <Trash2 size={16} aria-hidden="true" /> Delete
          </button>
        )}
      </div>
      {dirty && invalid && <p className="text-meta">Fix the title, description or a cell that is over its limit before saving.</p>}
      {editable && dirty && <p className="text-meta">Export downloads the saved notebook, not unsaved changes.</p>}

      {confirming === 'replace' && (
        <p className="surface rounded-box flex flex-wrap items-center gap-2 p-3" role="alert">
          <span className="text-meta-strong">You have unsaved changes that replacing discards. Continue?</span>
          <button type="button" className="button-primary" onClick={() => onReplace(version)}>
            Replace anyway
          </button>
          <button type="button" className="button-secondary" onClick={() => setConfirming(null)}>
            Cancel
          </button>
        </p>
      )}

      {editable && (
        <PublishPanel
          id={data.id}
          status={status}
          description={doc.description}
          maxDescriptionLength={config.maxDescriptionLength}
          dirty={dirty}
          onChanged={(next, _description, nextVersion) => {
            setStatus(next)
            setVersion(nextVersion)
          }}
        />
      )}
    </div>
  )
}

// One notebook: the editor for a readable one, metadata only for an old-format or unreadable one.
export default function NotebookView({ id, config, onClose }: Props) {
  const query = useGetNotebookQuery(id)
  // The version to replace against (the editor's, which a publish or save may have advanced).
  const [replacing, setReplacing] = useState<number | null>(null)
  // Bumped to rebuild the working copy (Reload, finished replace); not on a save.
  const [generation, setGeneration] = useState(0)
  // The notebook returned by a finished replace, shown until the next reload.
  const [replaced, setReplaced] = useState<StoredNotebook | null>(null)
  const data = replaced ?? query.data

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

  const reload = async () => {
    setReplacing(null)
    setReplaced(null)
    await query.refetch()
    setGeneration((g) => g + 1)
  }

  if (replacing !== null) {
    return (
      <ImportPanel
        target={{ kind: 'replace', id, version: replacing }}
        maxImportBytes={config.maxImportBytes}
        maxTitleLength={config.maxTitleLength}
        onOpen={(notebook) => {
          setReplaced(notebook)
          setReplacing(null)
          setGeneration((g) => g + 1)
        }}
        onCancel={() => void reload()}
        onReload={() => void reload()}
      />
    )
  }

  return <NotebookBody key={`${data.id}:${generation}`} data={data} config={config} onReplace={setReplacing} onReload={() => void reload()} onClose={onClose} />
}
