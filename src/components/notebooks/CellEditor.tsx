'use client'

import { ArrowDown, ArrowUp, Code, Loader2, Play, Plus, Trash2, Type } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { charCount } from '../../lib/notebookDoc.ts'
import type { Cell } from '../../lib/notebookDoc.ts'
import CharCounter from '../blog/CharCounter.tsx'
import NotebookTextCell from './NotebookTextCell.tsx'
import OutputView from './OutputView.tsx'

interface Props {
  cell: Cell
  index: number
  count: number
  maxSourceLength: number
  /** Run controls exist only when the runner is available. */
  canRun: boolean
  running: boolean
  /** Another cell of this notebook is running: this one cannot start. */
  runBlocked: boolean
  onChange: (source: string) => void
  onRun: () => void
  onMove: (direction: -1 | 1) => void
  onDelete: () => void
  onAdd: (type: 'text' | 'code', where: 'above' | 'below') => void
  canAdd: boolean
}

export default function CellEditor({
  cell,
  index,
  count,
  maxSourceLength,
  canRun,
  running,
  runBlocked,
  onChange,
  onRun,
  onMove,
  onDelete,
  onAdd,
  canAdd,
}: Props) {
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const [preview, setPreview] = useState(false)
  const isCode = cell.type === 'code'
  const chars = charCount(cell.source)

  // The field grows with its text (no inner scrollbar).
  useLayoutEffect(() => {
    const el = areaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [cell.source, preview])

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isCode && event.key === 'Enter' && event.shiftKey) {
      event.preventDefault()
      if (canRun && !running && !runBlocked) onRun()
      return
    }
    if (isCode && event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      // Tab inserts four spaces (Escape then Tab moves on, as expected for a code field).
      event.preventDefault()
      const el = event.currentTarget
      const { selectionStart, selectionEnd, value } = el
      const next = `${value.slice(0, selectionStart)}    ${value.slice(selectionEnd)}`
      onChange(next)
      requestAnimationFrame(() => el.setSelectionRange(selectionStart + 4, selectionStart + 4))
    }
  }

  const label = isCode ? `Code cell ${index + 1}` : `Text cell ${index + 1}`

  return (
    <section className="notebook-editor-cell surface rounded-box flex flex-col gap-2 p-3" data-running={running ? 'true' : undefined} aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="notebook-badge" data-kind={cell.type}>
            {isCode ? 'Code' : 'Text'}
          </span>
          {isCode && <span className="text-meta">{`In [${cell.executionCount ?? ' '}]`}</span>}
          {isCode && canRun && (
            <button type="button" className="button-secondary flex items-center gap-2" disabled={running || runBlocked} onClick={onRun} aria-label={`Run ${label}`}>
              {running ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
              {running ? 'Running' : 'Run'}
            </button>
          )}
          {!isCode && (
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" className="toggle toggle-sm" checked={preview} onChange={(event) => setPreview(event.target.checked)} />
              <span className="text-meta-strong">Preview</span>
            </label>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" className="button-secondary" disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move ${label} up`}>
            <ArrowUp size={16} aria-hidden="true" />
          </button>
          <button type="button" className="button-secondary" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`Move ${label} down`}>
            <ArrowDown size={16} aria-hidden="true" />
          </button>
          <button type="button" className="button-secondary" onClick={onDelete} aria-label={`Delete ${label}`}>
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {!isCode && preview ? (
        <div className="notebook-cell-preview rounded-box border border-base-300 p-3">
          {cell.source.trim() === '' ? <p className="text-muted">Nothing to preview.</p> : <NotebookTextCell source={cell.source} />}
        </div>
      ) : (
        <textarea
          ref={areaRef}
          className={isCode ? 'notebook-code-input' : 'notebook-text-input'}
          aria-label={isCode ? `Code of ${label}` : `Text of ${label}`}
          rows={isCode ? 3 : 2}
          spellCheck={!isCode}
          autoCapitalize={isCode ? 'off' : undefined}
          autoCorrect={isCode ? 'off' : undefined}
          placeholder={isCode ? 'Python code (Shift+Enter runs it)' : 'Markdown text'}
          value={cell.source}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
      )}
      <CharCounter label={`${label} length`} count={chars} max={maxSourceLength} />

      {cell.type === 'code' && cell.outputs.length > 0 && (
        <div className="flex flex-col gap-2" aria-label="Outputs">
          {cell.outputs.map((output, i) => (
            <OutputView key={i} output={output} />
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-meta">Add</span>
        <button type="button" className="button-secondary flex items-center gap-1" disabled={!canAdd} onClick={() => onAdd('code', 'above')} aria-label={`Add a code cell above ${label}`}>
          <Plus size={14} aria-hidden="true" /> <Code size={14} aria-hidden="true" /> above
        </button>
        <button type="button" className="button-secondary flex items-center gap-1" disabled={!canAdd} onClick={() => onAdd('text', 'above')} aria-label={`Add a text cell above ${label}`}>
          <Plus size={14} aria-hidden="true" /> <Type size={14} aria-hidden="true" /> above
        </button>
        <button type="button" className="button-secondary flex items-center gap-1" disabled={!canAdd} onClick={() => onAdd('code', 'below')} aria-label={`Add a code cell below ${label}`}>
          <Plus size={14} aria-hidden="true" /> <Code size={14} aria-hidden="true" /> below
        </button>
        <button type="button" className="button-secondary flex items-center gap-1" disabled={!canAdd} onClick={() => onAdd('text', 'below')} aria-label={`Add a text cell below ${label}`}>
          <Plus size={14} aria-hidden="true" /> <Type size={14} aria-hidden="true" /> below
        </button>
      </div>
    </section>
  )
}
