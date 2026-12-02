'use client'

import { FileUp } from 'lucide-react'
import { useId, useState } from 'react'
import type { ImportReport } from '../../lib/nbformat.ts'
import type { StoredNotebook } from '../../lib/notebookResponses.ts'
import type { ApiError } from '../../store/api.ts'
import { useImportNotebookMutation, useReplaceNotebookMutation } from '../../store/api.ts'
import CharCounter from '../blog/CharCounter.tsx'

const DEFAULT_MAX_IMPORT_BYTES = 5_000_000

export type ImportTarget = { kind: 'new' } | { kind: 'replace'; id: string; version: number }

interface Props {
  target: ImportTarget
  maxImportBytes?: number
  maxTitleLength: number
  /** Called when the author leaves the finished panel; receives the stored notebook. */
  onOpen: (notebook: StoredNotebook) => void
  onCancel: () => void
  /** Offered after a version conflict on replace. */
  onReload?: () => void
}

const stripExtension = (name: string) => name.replace(/\.ipynb$/i, '')
const count = (text: string) => Array.from(text).length
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function ReportView({ report }: { report: ImportReport }) {
  return (
    <div className="flex flex-col gap-1" role="status">
      <p className="text-meta-strong font-semibold">Import finished</p>
      <ul className="text-meta list-disc pl-5">
        <li>{plural(report.cells, 'cell', 'cells')}</li>
        <li>{plural(report.outputsKept, 'output', 'outputs')} kept</li>
        <li>{plural(report.outputsRemoved, 'output', 'outputs')} with removed content</li>
        {report.outputsCut > 0 && <li>{plural(report.outputsCut, 'output', 'outputs')} cut at the size limit</li>}
        {report.imagesRemoved > 0 && <li>{plural(report.imagesRemoved, 'image', 'images')} removed</li>}
      </ul>
      {report.removedTypes.length > 0 && <p className="text-meta">Removed: {report.removedTypes.join(', ')}</p>}
    </div>
  )
}

// Import (new notebook) and "Replace by importing a newer file": the file is read and parsed in the
// browser and the parsed object is sent; the server sanitises it again.
export default function ImportPanel({ target, maxImportBytes, maxTitleLength, onOpen, onCancel, onReload }: Props) {
  const limit = maxImportBytes ?? DEFAULT_MAX_IMPORT_BYTES
  const [importNotebook, { isLoading: importing }] = useImportNotebookMutation()
  const [replaceNotebook, { isLoading: replacing }] = useReplaceNotebookMutation()
  const inputId = useId()
  const [parsed, setParsed] = useState<unknown>(null)
  const [fileName, setFileName] = useState('')
  const [title, setTitle] = useState('')
  const [problem, setProblem] = useState('')
  const [conflict, setConflict] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [result, setResult] = useState<{ notebook: StoredNotebook; report: ImportReport } | null>(null)
  const busy = importing || replacing
  const replace = target.kind === 'replace'
  const limitMb = (limit / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 1 })

  const choose = async (file: File | undefined) => {
    setParsed(null)
    setProblem('')
    setConflict(false)
    if (!file) return
    setFileName(file.name)
    if (!/\.ipynb$/i.test(file.name)) {
      setProblem('Choose a Jupyter notebook file (.ipynb).')
      return
    }
    if (file.size > limit) {
      setProblem(`This file is too large (${(file.size / 1_000_000).toFixed(1)} MB). The limit is ${limitMb} MB.`)
      return
    }
    try {
      const value: unknown = JSON.parse(await file.text())
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object')
      setParsed(value)
      if (!replace) setTitle(Array.from(stripExtension(file.name)).slice(0, maxTitleLength).join(''))
    } catch {
      setProblem('This file is not a valid notebook: it is not readable as JSON.')
    }
  }

  const titleLength = count(title)
  const titleBad = !replace && (title.trim() === '' || titleLength > maxTitleLength)

  const submit = async () => {
    if (parsed === null) return
    setProblem('')
    setConflict(false)
    try {
      const done =
        target.kind === 'replace'
          ? await replaceNotebook({ id: target.id, notebook: parsed, version: target.version }).unwrap()
          : await importNotebook({ title: title.trim(), notebook: parsed }).unwrap()
      setResult(done)
    } catch (err) {
      // The error snackbar already told the user; a version conflict also offers Reload.
      if ((err as ApiError | undefined)?.status === 409) setConflict(true)
    }
  }

  const heading = replace ? 'Replace by importing a newer file' : 'Import a notebook'

  return (
    <section className="surface rounded-box flex flex-col gap-4 p-4" aria-label={heading}>
      <p className="font-semibold">{heading}</p>
      {result ? (
        <>
          <ReportView report={result.report} />
          <div>
            <button type="button" className="button-primary" onClick={() => onOpen(result.notebook)}>
              {replace ? 'Done' : 'Open notebook'}
            </button>
          </div>
        </>
      ) : (
        <>
          <label
            htmlFor={inputId}
            className="notebook-dropzone"
            data-active={dragging}
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              void choose(event.dataTransfer.files[0])
            }}
          >
            <FileUp size={24} aria-hidden="true" />
            <span className="font-semibold">{fileName || 'Choose a .ipynb file or drop it here'}</span>
            <span className="text-meta">Up to {limitMb} MB.</span>
            <input id={inputId} type="file" accept=".ipynb,application/json" className="sr-only" onChange={(event) => void choose(event.target.files?.[0])} />
          </label>
          <p className="text-meta">
            Text, tables as plain text and PNG, JPEG, GIF and WebP images are kept. HTML, SVG, JavaScript and widget outputs are removed, and the
            notebook is never run.
          </p>
          {problem && (
            <p className="text-error" role="alert">
              {problem}
            </p>
          )}
          {parsed !== null && !replace && (
            <label className="flex flex-col gap-1">
              <span className="text-meta-strong">Title</span>
              <input className="input input-bordered w-full" value={title} onChange={(event) => setTitle(event.target.value)} />
              <CharCounter label="Title length" count={titleLength} max={maxTitleLength} />
            </label>
          )}
          {conflict && (
            <p className="text-error" role="alert">
              This notebook changed since you opened it. Reload it, then import again.{' '}
              {onReload && (
                <button type="button" className="button-secondary" onClick={onReload}>
                  Reload
                </button>
              )}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="button-primary" disabled={busy || parsed === null || titleBad} onClick={() => void submit()}>
              {busy ? 'Importing...' : replace ? 'Replace content' : 'Import'}
            </button>
            <button type="button" className="button-secondary" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
          </div>
        </>
      )}
    </section>
  )
}
