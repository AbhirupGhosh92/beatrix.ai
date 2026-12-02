// The notebook editor's model (OpenSpec change notebook-creation, design D3): a pure reducer over the
// notebook's title, description and cells. No React, no I/O. Outputs are data: only clearOutputs and
// setOutputs mark a cell's outputs for sending, so a save never resends outputs the author did not touch.
import type { NbCell, NbCellEdit, NbOutput } from './nbformat.ts'
import type { StoredNotebook } from './notebookResponses.ts'

export type EditorCellType = 'markdown' | 'raw' | 'code'

export interface EditorCell {
  id: string
  cell_type: EditorCellType
  source: string
  outputs: NbOutput[]
  executionCount: number | null
  /** True once the outputs were cleared or set after the last save; only then are they sent. */
  outputsChanged: boolean
}

export interface EditorNotebook {
  title: string
  description: string
  cells: EditorCell[]
}

export interface EditorState {
  doc: EditorNotebook
  /** Signature of the last saved document; dirty means the current one differs. */
  savedKey: string
}

export type EditorAction =
  | { type: 'addCell'; position: number; cellType: EditorCellType; id: string }
  | { type: 'updateSource'; cellId: string; source: string }
  | { type: 'moveCell'; cellId: string; direction: 'up' | 'down' }
  | { type: 'deleteCell'; cellId: string }
  | { type: 'duplicateCell'; cellId: string; id: string }
  | { type: 'clearOutputs'; cellId: string }
  | { type: 'setOutputs'; cellId: string; outputs: NbOutput[]; executionCount: number | null }
  | { type: 'setMeta'; title: string; description: string }
  | { type: 'markSaved'; stored: StoredNotebook }

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** A new client-side cell id, valid for ^[A-Za-z0-9_-]{1,64}$. Called by the UI, never by the reducer. */
export function newCellId(): string {
  const bytes = new Uint8Array(10)
  globalThis.crypto.getRandomValues(bytes)
  let out = 'cell-'
  for (const b of bytes) out += ID_ALPHABET[b % ID_ALPHABET.length]
  return out
}

function fromCell(cell: NbCell): EditorCell {
  if (cell.cell_type === 'code') {
    return {
      id: cell.id,
      cell_type: 'code',
      source: cell.source,
      outputs: cell.outputs,
      executionCount: cell.execution_count,
      outputsChanged: false,
    }
  }
  return { id: cell.id, cell_type: cell.cell_type, source: cell.source, outputs: [], executionCount: null, outputsChanged: false }
}

export function fromStored(stored: StoredNotebook): EditorNotebook {
  return {
    title: stored.title,
    description: stored.description,
    cells: stored.notebook ? stored.notebook.cells.map(fromCell) : [],
  }
}

const keyOf = (doc: EditorNotebook): string =>
  JSON.stringify([doc.title, doc.description, doc.cells.map((c) => [c.id, c.cell_type, c.source, c.outputsChanged])])

export function initialState(stored: StoredNotebook): EditorState {
  const doc = fromStored(stored)
  return { doc, savedKey: keyOf(doc) }
}

export function isDirty(state: EditorState): boolean {
  return keyOf(state.doc) !== state.savedKey
}

function mapCell(cells: EditorCell[], id: string, change: (cell: EditorCell) => EditorCell): EditorCell[] {
  return cells.map((c) => (c.id === id ? change(c) : c))
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const { doc } = state
  switch (action.type) {
    case 'addCell': {
      if (doc.cells.some((c) => c.id === action.id)) return state
      const cell: EditorCell = { id: action.id, cell_type: action.cellType, source: '', outputs: [], executionCount: null, outputsChanged: false }
      const at = Math.max(0, Math.min(action.position, doc.cells.length))
      const cells = [...doc.cells.slice(0, at), cell, ...doc.cells.slice(at)]
      return { ...state, doc: { ...doc, cells } }
    }
    case 'updateSource':
      return { ...state, doc: { ...doc, cells: mapCell(doc.cells, action.cellId, (c) => ({ ...c, source: action.source })) } }
    case 'moveCell': {
      const i = doc.cells.findIndex((c) => c.id === action.cellId)
      const j = action.direction === 'up' ? i - 1 : i + 1
      if (i < 0 || j < 0 || j >= doc.cells.length) return state
      const cells = [...doc.cells]
      ;[cells[i], cells[j]] = [cells[j], cells[i]]
      return { ...state, doc: { ...doc, cells } }
    }
    case 'deleteCell':
      return { ...state, doc: { ...doc, cells: doc.cells.filter((c) => c.id !== action.cellId) } }
    case 'duplicateCell': {
      const i = doc.cells.findIndex((c) => c.id === action.cellId)
      if (i < 0 || doc.cells.some((c) => c.id === action.id)) return state
      // The copy has a new id and inherits no outputs (a stored id would keep its stored outputs).
      const copy: EditorCell = { ...doc.cells[i], id: action.id, outputs: [], executionCount: null, outputsChanged: false }
      const cells = [...doc.cells.slice(0, i + 1), copy, ...doc.cells.slice(i + 1)]
      return { ...state, doc: { ...doc, cells } }
    }
    case 'clearOutputs':
      return {
        ...state,
        doc: {
          ...doc,
          cells: mapCell(doc.cells, action.cellId, (c) => (c.cell_type === 'code' ? { ...c, outputs: [], executionCount: null, outputsChanged: true } : c)),
        },
      }
    case 'setOutputs':
      return {
        ...state,
        doc: {
          ...doc,
          cells: mapCell(doc.cells, action.cellId, (c) =>
            c.cell_type === 'code' ? { ...c, outputs: action.outputs, executionCount: action.executionCount, outputsChanged: true } : c,
          ),
        },
      }
    case 'setMeta':
      return { ...state, doc: { ...doc, title: action.title, description: action.description } }
    case 'markSaved': {
      // A metadata-only answer (a notebook without readable cells) keeps the cells as they are.
      const next = action.stored.notebook ? fromStored(action.stored) : { ...doc, title: action.stored.title, description: action.stored.description }
      return { doc: next, savedKey: keyOf(next) }
    }
  }
}

/** The body of a save. Outputs are sent only for cells whose outputs changed; `includeCells` false is a metadata-only save. */
export function toSavePayload(
  state: EditorState,
  version: number,
  includeCells = true,
): { version: number; title: string; description: string; cells?: NbCellEdit[] } {
  const { doc } = state
  const payload: { version: number; title: string; description: string; cells?: NbCellEdit[] } = {
    version,
    title: doc.title.trim(),
    description: doc.description.trim(),
  }
  if (includeCells) {
    payload.cells = doc.cells.map((c) => {
      const edit: NbCellEdit = { id: c.id, cell_type: c.cell_type, source: c.source }
      if (c.cell_type === 'code' && c.outputsChanged) {
        edit.outputs = c.outputs
        edit.execution_count = c.executionCount
      }
      return edit
    })
  }
  return payload
}
