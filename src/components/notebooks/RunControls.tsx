'use client'

import { Play, RotateCcw, Square } from 'lucide-react'

interface Props {
  /** From the runner status: false renders only the note, never a control. */
  available: boolean
  running: boolean
  onRunAll: () => void
  onInterrupt: () => void
  onRestart: () => void
}

// Notebook-level run controls. Nothing is rendered as a control when the runner is unavailable.
export default function RunControls({ available, running, onRunAll, onInterrupt, onRestart }: Props) {
  if (!available) {
    return <p className="text-meta">Running code works only on a local run of the site. Here you can write, save and publish notebooks.</p>
  }
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Run controls">
      <button type="button" className="button-secondary flex items-center gap-2" disabled={running} onClick={onRunAll}>
        <Play size={16} aria-hidden="true" /> Run all
      </button>
      <button type="button" className="button-secondary flex items-center gap-2" disabled={!running} onClick={onInterrupt}>
        <Square size={16} aria-hidden="true" /> Interrupt
      </button>
      <button type="button" className="button-secondary flex items-center gap-2" onClick={onRestart}>
        <RotateCcw size={16} aria-hidden="true" /> Restart kernel
      </button>
    </div>
  )
}
