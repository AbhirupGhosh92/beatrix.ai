'use client'

import { ArrowLeft, Plus, RefreshCw, Save } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { NotebookEditorConfig } from '../../data/notebookConfig.ts'
import { NOTEBOOK_FORMAT, NOTEBOOK_LANGUAGE, NOTEBOOK_VERSION, charCount, validateNotebook } from '../../lib/notebookDoc.ts'
import type { Cell, Notebook, NotebookLimits } from '../../lib/notebookDoc.ts'
import type { NotebookStatus, StoredNotebook } from '../../lib/notebookResponses.ts'
import type { ApiError } from '../../store/api.ts'
import {
  useGetNotebookQuery,
  useGetRunnerStatusQuery,
  useInterruptNotebookMutation,
  useRestartNotebookMutation,
  useRunNotebookCellMutation,
  useSaveNotebookMutation,
} from '../../store/api.ts'
import { useAppDispatch } from '../../store/hooks.ts'
import { notify } from '../../store/notifications.ts'
import CharCounter from '../blog/CharCounter.tsx'
import { ErrorState, SkeletonPage } from '../ui/Skeleton.tsx'
import CellEditor from './CellEditor.tsx'
import PublishPanel from './PublishPanel.tsx'
import RunControls from './RunControls.tsx'

interface Props {
  /** null for a new notebook. */
  id: string | null
  config: NotebookEditorConfig
  /** A new notebook got its id: open it (the form stays mounted). */
  onOpen: (id: string) => void
  onClose: () => void
}

export default function NotebookEditor({ id, config, onOpen, onClose }: Props) {
  // The id this form created with its first save: while `id` is that id the same form stays mounted.
  const [created, setCreated] = useState<string | null>(null)
  const keepForm = id === null || id === created
  const query = useGetNotebookQuery(id ?? '', { skip: keepForm, refetchOnMountOrArgChange: true })
  const [reloadKey, setReloadKey] = useState(0)

  if (keepForm) {
    return (
      <NotebookForm
        key="new"
        stored={null}
        config={config}
        onOpen={(openedId) => {
          setCreated(openedId)
          onOpen(openedId)
        }}
        onClose={onClose}
        onReload={() => {
          setCreated(null)
          setReloadKey((n) => n + 1)
        }}
      />
    )
  }
  if (query.isLoading || query.isFetching) return <SkeletonPage label="Loading the notebook" />
  if (!query.data) {
    const message = (query.error && 'message' in query.error ? query.error.message : undefined) ?? 'The notebook could not be loaded.'
    return <ErrorState message={message} onRetry={() => void query.refetch()} />
  }
  return (
    <NotebookForm
      key={`${query.data.id}-${reloadKey}`}
      stored={query.data}
      config={config}
      onOpen={onOpen}
      onClose={onClose}
      onReload={() => {
        void query.refetch().then(() => setReloadKey((n) => n + 1))
      }}
    />
  )
}

/** A cell id that is not used yet, within the stored format's `[A-Za-z0-9_-]{1,40}`. */
function newCellId(used: Set<string>): string {
  for (;;) {
    const id = `c${Math.random().toString(36).slice(2, 10)}`
    if (!used.has(id)) return id
  }
}

function newCell(type: 'text' | 'code', used: Set<string>): Cell {
  const id = newCellId(used)
  return type === 'text' ? { id, type: 'text', source: '' } : { id, type: 'code', source: '', executionCount: null, outputs: [] }
}

/** One kernel id per editor session, kept after the first save so kernel state survives saving. */
function newKernelId(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return `draft-${Array.from(bytes, (b) => (b % 36).toString(36)).join('')}`
}

function limitsOf(config: NotebookEditorConfig): NotebookLimits {
  return {
    maxCellsPerNotebook: config.maxCellsPerNotebook,
    maxNotebookBytes: config.maxNotebookBytes,
    maxCellSourceLength: config.maxCellSourceLength,
    maxOutputTextBytes: config.maxOutputTextBytes,
    maxImageBytes: config.maxImageBytes,
    maxImagesPerCell: config.maxImagesPerCell,
    maxTableRows: config.maxTableRows,
    maxTableColumns: config.maxTableColumns,
  }
}

interface FormProps extends Omit<Props, 'id'> {
  stored: StoredNotebook | null
  onReload: () => void
}

function NotebookForm({ stored, config, onOpen, onClose, onReload }: FormProps) {
  const dispatch = useAppDispatch()
  const [saveNotebook, { isLoading: saving }] = useSaveNotebookMutation()
  const [runCell] = useRunNotebookCellMutation()
  const [interrupt] = useInterruptNotebookMutation()
  const [restart] = useRestartNotebookMutation()
  const runner = useGetRunnerStatusQuery()
  const canRun = runner.data?.available === true

  const [kernelId] = useState(newKernelId)
  const [title, setTitle] = useState(stored?.title ?? '')
  const [cells, setCells] = useState<Cell[]>(() => stored?.notebook.cells ?? [newCell('code', new Set())])
  const [notebookId, setNotebookId] = useState(stored?.id ?? null)
  const [version, setVersion] = useState(stored?.version)
  const [status, setStatus] = useState<NotebookStatus>(stored?.status ?? 'draft')
  const [description, setDescription] = useState(stored?.description ?? '')
  const [conflict, setConflict] = useState(false)
  const [confirmingLeave, setConfirmingLeave] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [runningAll, setRunningAll] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)

  const cellsRef = useRef(cells)
  useEffect(() => {
    cellsRef.current = cells
  }, [cells])
  const stopRef = useRef(false)

  // What was last saved (or loaded): the working copy is dirty when it differs.
  const [savedKey, setSavedKey] = useState(() => JSON.stringify([stored?.title ?? '', stored?.notebook.cells ?? null]))
  const currentKey = useMemo(() => JSON.stringify([title, cells]), [title, cells])
  const dirty = notebookId === null ? true : currentKey !== savedKey

  // Leaving the page with unsaved work asks the browser to confirm.
  useEffect(() => {
    if (!dirty) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])

  const notebook: Notebook = useMemo(
    () => ({ format: NOTEBOOK_FORMAT, version: NOTEBOOK_VERSION, language: NOTEBOOK_LANGUAGE, cells }),
    [cells],
  )
  const checked = useMemo((): string | null => {
    try {
      validateNotebook(notebook, limitsOf(config))
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'The notebook is not valid.'
    }
  }, [notebook, config])

  const titleChars = charCount(title)
  const problems = [
    title.trim() === '' ? 'Add a title.' : null,
    titleChars > config.maxTitleLength ? `The title is over the limit of ${config.maxTitleLength} characters.` : null,
    cells.length > config.maxCellsPerNotebook ? `A notebook holds at most ${config.maxCellsPerNotebook} cells.` : null,
    cells.some((c) => charCount(c.source) > config.maxCellSourceLength) ? `A cell is over the limit of ${config.maxCellSourceLength} characters.` : null,
    checked,
  ].filter((p): p is string => p !== null)
  const running = runningId !== null

  const save = async () => {
    if (problems.length > 0) return
    try {
      const result = await saveNotebook({
        ...(notebookId ? { id: notebookId, version } : {}),
        title: title.trim(),
        notebook,
      }).unwrap()
      setConflict(false)
      setVersion(result.version)
      setStatus(result.status)
      setDescription(result.description)
      setSavedKey(JSON.stringify([title, cellsRef.current]))
      if (!notebookId) {
        setNotebookId(result.id)
        onOpen(result.id)
      }
    } catch (err) {
      // The error snackbar already told the user; a version conflict also offers Reload.
      if ((err as ApiError | undefined)?.status === 409) setConflict(true)
    }
  }

  const update = (cellId: string, change: (cell: Cell) => Cell) => setCells((list) => list.map((c) => (c.id === cellId ? change(c) : c)))

  const add = (index: number, type: 'text' | 'code', where: 'above' | 'below') => {
    setCells((list) => {
      const cell = newCell(type, new Set(list.map((c) => c.id)))
      const at = where === 'above' ? index : index + 1
      return [...list.slice(0, at), cell, ...list.slice(at)]
    })
  }
  const move = (index: number, direction: -1 | 1) =>
    setCells((list) => {
      const to = index + direction
      if (to < 0 || to >= list.length) return list
      const next = [...list]
      ;[next[index], next[to]] = [next[to], next[index]]
      return next
    })
  const remove = (cellId: string) => setCells((list) => list.filter((c) => c.id !== cellId))

  /** Runs one code cell and merges the result; true when it finished without an error. */
  const run = async (cellId: string): Promise<boolean> => {
    const cell = cellsRef.current.find((c) => c.id === cellId)
    if (!cell || cell.type !== 'code') return true
    setRunError(null)
    setRunningId(cellId)
    try {
      const result = await runCell({ id: kernelId, cellId, code: cell.source }).unwrap()
      setCells((list) =>
        list.map((c) => (c.id === cellId && c.type === 'code' ? { ...c, outputs: result.outputs, executionCount: result.executionCount } : c)),
      )
      return result.status === 'ok'
    } catch (err) {
      // A 409 (kernel busy) or any runner error is already in the snackbar; keep a note beside the controls too.
      setRunError((err as ApiError | undefined)?.message ?? 'The cell could not be run.')
      return false
    } finally {
      setRunningId(null)
    }
  }

  const runAll = async () => {
    stopRef.current = false
    setRunningAll(true)
    try {
      for (const cell of cellsRef.current.filter((c) => c.type === 'code')) {
        if (stopRef.current) break
        if (!(await run(cell.id))) break
      }
    } finally {
      setRunningAll(false)
    }
  }

  const doInterrupt = async () => {
    stopRef.current = true
    try {
      await interrupt(kernelId).unwrap()
    } catch {
      // Already reported by the error snackbar.
    }
  }

  const doRestart = async () => {
    stopRef.current = true
    try {
      await restart(kernelId).unwrap()
      dispatch(notify('success', 'Kernel restarted. Variables were cleared.'))
    } catch {
      // Already reported by the error snackbar.
    }
  }

  const close = () => {
    if (dirty && !confirmingLeave) {
      setConfirmingLeave(true)
      return
    }
    onClose()
  }

  const busy = saving
  const atCap = cells.length >= config.maxCellsPerNotebook

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="button-secondary flex items-center gap-2" onClick={close}>
          <ArrowLeft size={16} aria-hidden="true" /> All notebooks
        </button>
        {dirty && <span className="notebook-badge" data-status="dirty">Unsaved changes</span>}
      </div>

      {confirmingLeave && (
        <div role="alert" className="alert alert-warning">
          <span className="min-w-0 break-words">You have unsaved changes. Leave and discard them?</span>
          <span className="flex gap-2">
            <button type="button" className="button-primary" onClick={onClose}>
              Discard and leave
            </button>
            <button type="button" className="button-secondary" onClick={() => setConfirmingLeave(false)}>
              Keep editing
            </button>
          </span>
        </div>
      )}

      {conflict && (
        <div role="alert" className="alert alert-warning">
          <span className="min-w-0 break-words">This notebook changed elsewhere. Reload to get the latest version (your unsaved edits here are lost).</span>
          <button type="button" className="button-secondary flex items-center gap-2" onClick={onReload}>
            <RefreshCw size={16} aria-hidden="true" /> Reload
          </button>
        </div>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-meta-strong font-semibold">Title</span>
        <input className="input input-bordered w-full" placeholder="Notebook title" value={title} onChange={(event) => setTitle(event.target.value.replace(/[\r\n]+/g, ' '))} />
        <CharCounter label="Title length" count={titleChars} max={config.maxTitleLength} />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <RunControls available={canRun} running={running || runningAll} onRunAll={() => void runAll()} onInterrupt={() => void doInterrupt()} onRestart={() => void doRestart()} />
        <CharCounter label="Cells in this notebook" count={cells.length} max={config.maxCellsPerNotebook} unit="cells" />
      </div>
      {runError && (
        <p className="text-meta" role="status">
          {runError}
        </p>
      )}

      <div className="flex flex-col gap-3">
        {cells.map((cell, i) => (
          <CellEditor
            key={cell.id}
            cell={cell}
            index={i}
            count={cells.length}
            maxSourceLength={config.maxCellSourceLength}
            canRun={canRun}
            running={runningId === cell.id}
            runBlocked={running}
            canAdd={!atCap}
            onChange={(source) => update(cell.id, (c) => ({ ...c, source }))}
            onRun={() => void run(cell.id)}
            onMove={(direction) => move(i, direction)}
            onDelete={() => remove(cell.id)}
            onAdd={(type, where) => add(i, type, where)}
          />
        ))}
        {cells.length === 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-muted">No cells yet.</p>
            <button type="button" className="button-secondary flex items-center gap-2" onClick={() => setCells([newCell('code', new Set())])}>
              <Plus size={16} aria-hidden="true" /> Add a code cell
            </button>
          </div>
        )}
      </div>

      {problems.length > 0 && (
        <ul className="text-meta" role="status">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="button-primary flex items-center gap-2" disabled={busy || problems.length > 0 || running} onClick={() => void save()}>
          <Save size={16} aria-hidden="true" /> Save
        </button>
        {!dirty && notebookId && <span className="text-meta">Saved</span>}
      </div>

      {notebookId ? (
        <PublishPanel
          key={notebookId}
          id={notebookId}
          status={status}
          initialDescription={description}
          maxDescriptionLength={config.maxDescriptionLength}
          dirty={dirty}
          onChanged={(nextStatus, nextDescription, nextVersion) => {
            setStatus(nextStatus)
            setDescription(nextDescription)
            setVersion(nextVersion)
          }}
        />
      ) : (
        <p className="text-meta">Save the notebook once to publish it.</p>
      )}
    </div>
  )
}
