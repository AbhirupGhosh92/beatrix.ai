'use client'

import { ArrowDown, ArrowUp, Copy, Eraser, Eye, Pencil, Trash2 } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { EditorAction, EditorCell } from '../../lib/notebookEditorState.ts'
import { newCellId } from '../../lib/notebookEditorState.ts'
import type { NotebookApi, NotebookModule } from '../../lib/notebookModules.ts'
import CharCounter from '../blog/CharCounter.tsx'
import NotebookTextCell from './NotebookTextCell.tsx'
import OutputView from './OutputView.tsx'

interface Props {
  cell: EditorCell
  index: number
  total: number
  notebookId: string
  maxSourceLength: number
  /** The notebook is at its cell limit: adding and duplicating are disabled. */
  atCellLimit: boolean
  disabled: boolean
  modules: readonly NotebookModule[]
  api: NotebookApi
  dispatch: (action: EditorAction) => void
}

const TAB = '    '
const TYPE_LABEL = { code: 'Code', markdown: 'Text', raw: 'Raw' } as const

// One cell as a card: type badge, execution count, the source as plain text (code) or Markdown with a
// preview, the stored outputs, and the toolbar. Editing is text only.
export default function CellEditor({ cell, index, total, notebookId, maxSourceLength, atCellLimit, disabled, modules, api, dispatch }: Props) {
  const [preview, setPreview] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  // Tab indents; Escape lets the next Tab leave the field, so the keyboard is never trapped.
  const trapTab = useRef(true)
  const caret = useRef<number | null>(null)
  const isCode = cell.cell_type === 'code'
  const isMarkdown = cell.cell_type === 'markdown'
  const label = `${TYPE_LABEL[cell.cell_type]} cell ${index + 1}`
  const length = Array.from(cell.source).length

  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
    if (caret.current !== null) {
      el.selectionStart = el.selectionEnd = caret.current
      caret.current = null
    }
  }, [cell.source, preview])

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!isCode) return
    if (event.key === 'Escape') {
      trapTab.current = false
      return
    }
    if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && trapTab.current) {
      event.preventDefault()
      const el = event.currentTarget
      const { selectionStart, selectionEnd, value } = el
      caret.current = selectionStart + TAB.length
      dispatch({ type: 'updateSource', cellId: cell.id, source: value.slice(0, selectionStart) + TAB + value.slice(selectionEnd) })
    }
  }

  const add = (position: number, cellType: 'markdown' | 'code') => dispatch({ type: 'addCell', position, cellType, id: newCellId() })
  const addDisabled = disabled || atCellLimit

  return (
    <article className="notebook-editor-cell surface rounded-box flex flex-col gap-3 p-3" aria-label={label} data-cell-type={cell.cell_type}>
      <div className="notebook-cell-header">
        <div className="flex flex-wrap items-center gap-2">
          <span className="notebook-badge" data-kind={cell.cell_type}>
            {TYPE_LABEL[cell.cell_type]}
          </span>
          {isCode && cell.executionCount !== null && <span className="text-meta">{`In [${cell.executionCount}]`}</span>}
        </div>
        <div className="notebook-cell-tools" role="group" aria-label={`${label} actions`}>
          <button type="button" className="button-secondary btn-square" aria-label="Move cell up" title="Move cell up" disabled={disabled || index === 0} onClick={() => dispatch({ type: 'moveCell', cellId: cell.id, direction: 'up' })}>
            <ArrowUp size={16} aria-hidden="true" />
          </button>
          <button type="button" className="button-secondary btn-square" aria-label="Move cell down" title="Move cell down" disabled={disabled || index === total - 1} onClick={() => dispatch({ type: 'moveCell', cellId: cell.id, direction: 'down' })}>
            <ArrowDown size={16} aria-hidden="true" />
          </button>
          <button type="button" className="button-secondary btn-square" aria-label="Duplicate cell" title="Duplicate cell" disabled={addDisabled} onClick={() => dispatch({ type: 'duplicateCell', cellId: cell.id, id: newCellId() })}>
            <Copy size={16} aria-hidden="true" />
          </button>
          <button type="button" className="button-secondary btn-square" aria-label="Delete cell" title="Delete cell" disabled={disabled} onClick={() => dispatch({ type: 'deleteCell', cellId: cell.id })}>
            <Trash2 size={16} aria-hidden="true" />
          </button>
          {isMarkdown && (
            <button type="button" className="button-secondary flex items-center gap-1" aria-pressed={preview} onClick={() => setPreview((value) => !value)}>
              {preview ? <Pencil size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
              {preview ? 'Edit' : 'Preview'}
            </button>
          )}
          {modules.map((m) => {
            const slot = m.cellActions?.({ cell: { ...cell }, notebookId, api })
            return slot ? (
              <span key={m.id} className="notebook-module-slot" data-module={m.id}>
                {slot}
              </span>
            ) : null
          })}
        </div>
      </div>
      <div className="notebook-cell-tools" role="group" aria-label={`${label} insert`}>
        <button type="button" className="button-secondary" disabled={addDisabled} onClick={() => add(index, 'markdown')}>
          Text above
        </button>
        <button type="button" className="button-secondary" disabled={addDisabled} onClick={() => add(index, 'code')}>
          Code above
        </button>
        <button type="button" className="button-secondary" disabled={addDisabled} onClick={() => add(index + 1, 'markdown')}>
          Text below
        </button>
        <button type="button" className="button-secondary" disabled={addDisabled} onClick={() => add(index + 1, 'code')}>
          Code below
        </button>
      </div>

      {isMarkdown && preview ? (
        <div className="notebook-cell-preview">{cell.source.trim() ? <NotebookTextCell source={cell.source} /> : <p className="text-muted">Nothing to preview.</p>}</div>
      ) : (
        <label className="flex flex-col gap-1">
          <span className="sr-only">{`${label} source`}</span>
          <textarea
            ref={area}
            className={`textarea textarea-bordered notebook-source-input w-full ${isCode ? 'font-mono' : ''}`}
            rows={isCode ? 3 : 2}
            value={cell.source}
            disabled={disabled}
            spellCheck={!isCode}
            autoCapitalize="off"
            autoCorrect="off"
            onChange={(event) => dispatch({ type: 'updateSource', cellId: cell.id, source: event.target.value })}
            onKeyDown={onKeyDown}
            onBlur={() => {
              trapTab.current = true
            }}
          />
        </label>
      )}
      <CharCounter label={`${label} length`} count={length} max={maxSourceLength} />

      {isCode && cell.outputs.length > 0 && (
        <div className="flex flex-col gap-2" role="group" aria-label="Saved outputs">
          {cell.outputs.map((output, i) => (
            <OutputView key={i} output={output} />
          ))}
          <div>
            <button type="button" className="button-secondary flex items-center gap-2" disabled={disabled} onClick={() => dispatch({ type: 'clearOutputs', cellId: cell.id })}>
              <Eraser size={16} aria-hidden="true" /> Clear outputs
            </button>
          </div>
        </div>
      )}
    </article>
  )
}
