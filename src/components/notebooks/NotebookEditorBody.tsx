'use client'

import { Plus } from 'lucide-react'
import type { NotebookEditorConfig } from '../../data/notebookConfig.ts'
import type { EditorAction, EditorNotebook } from '../../lib/notebookEditorState.ts'
import { newCellId } from '../../lib/notebookEditorState.ts'
import type { NotebookApi } from '../../lib/notebookModules.ts'
import { getNotebookModules } from '../../lib/notebookModules.ts'
import CharCounter from '../blog/CharCounter.tsx'
import CellEditor from './CellEditor.tsx'

interface Props {
  notebookId: string
  doc: EditorNotebook
  config: Pick<NotebookEditorConfig, 'maxTitleLength' | 'maxDescriptionLength' | 'maxCellsPerNotebook' | 'maxCellSourceLength'>
  /** False for a notebook without readable cells: only title and description. */
  showCells: boolean
  /** While a save is in flight every field and control is disabled. */
  disabled: boolean
  dispatch: (action: EditorAction) => void
}

const count = (text: string) => Array.from(text).length

// The editable part of a notebook: title, description, the cells and their toolbars, and the slots for
// notebook modules (none are registered today). Presentational: props only, no store hooks.
export default function NotebookEditorBody({ notebookId, doc, config, showCells, disabled, dispatch }: Props) {
  const modules = getNotebookModules()
  const api: NotebookApi = {
    setOutputs: (cellId, outputs, executionCount) => dispatch({ type: 'setOutputs', cellId, outputs, executionCount }),
    clearOutputs: (cellId) => dispatch({ type: 'clearOutputs', cellId }),
  }
  const atCellLimit = doc.cells.length >= config.maxCellsPerNotebook
  const slots = modules.map((m) => ({ id: m.id, node: m.notebookActions?.({ notebookId, api }) })).filter((s) => s.node)

  return (
    <div className="flex flex-col gap-6">
      <section className="surface rounded-box flex flex-col gap-3 p-4" aria-label="Title and description">
        <label className="flex flex-col gap-1">
          <span className="text-meta-strong">Title</span>
          <input
            className="input input-bordered w-full"
            value={doc.title}
            disabled={disabled}
            onChange={(event) => dispatch({ type: 'setMeta', title: event.target.value, description: doc.description })}
          />
          <CharCounter label="Title length" count={count(doc.title)} max={config.maxTitleLength} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-meta-strong">Description (shown in the public list; leave empty to use the first text cell)</span>
          <textarea
            className="textarea textarea-bordered w-full"
            rows={2}
            value={doc.description}
            disabled={disabled}
            onChange={(event) => dispatch({ type: 'setMeta', title: doc.title, description: event.target.value })}
          />
          <CharCounter label="Description length" count={count(doc.description)} max={config.maxDescriptionLength} />
        </label>
      </section>

      {showCells && (
        <section className="flex flex-col gap-3" aria-label="Notebook cells">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CharCounter label="Cells" count={doc.cells.length} max={config.maxCellsPerNotebook} unit={doc.cells.length === 1 ? 'cell' : 'cells'} />
            {slots.length > 0 && (
              <div className="notebook-cell-tools" role="group" aria-label="Notebook actions">
                {slots.map((s) => (
                  <span key={s.id} className="notebook-module-slot" data-module={s.id}>
                    {s.node}
                  </span>
                ))}
              </div>
            )}
          </div>
          {doc.cells.length === 0 && <p className="text-muted">This notebook has no cells. Add one below.</p>}
          {doc.cells.map((cell, index) => (
            <CellEditor
              key={cell.id}
              cell={cell}
              index={index}
              total={doc.cells.length}
              notebookId={notebookId}
              maxSourceLength={config.maxCellSourceLength}
              atCellLimit={atCellLimit}
              disabled={disabled}
              modules={modules}
              api={api}
              dispatch={dispatch}
            />
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="button-secondary flex items-center gap-2"
              disabled={disabled || atCellLimit}
              onClick={() => dispatch({ type: 'addCell', position: doc.cells.length, cellType: 'markdown', id: newCellId() })}
            >
              <Plus size={16} aria-hidden="true" /> Add text cell
            </button>
            <button
              type="button"
              className="button-secondary flex items-center gap-2"
              disabled={disabled || atCellLimit}
              onClick={() => dispatch({ type: 'addCell', position: doc.cells.length, cellType: 'code', id: newCellId() })}
            >
              <Plus size={16} aria-hidden="true" /> Add code cell
            </button>
            {atCellLimit && <span className="text-meta">The notebook is at its limit of {config.maxCellsPerNotebook} cells.</span>}
          </div>
        </section>
      )}
    </div>
  )
}
