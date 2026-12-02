// Extension point for notebook modules (OpenSpec change notebook-creation, design D3). A module can add
// controls to a cell's toolbar or the notebook toolbar and write data into cells through `api`. This file
// only holds the registry: it is empty by default and contains no behavior of its own.
import type { ReactNode } from 'react'
import type { NbOutput } from './nbformat.ts'
import type { EditorCell } from './notebookEditorState.ts'

export interface NotebookApi {
  setOutputs(cellId: string, outputs: NbOutput[], executionCount: number | null): void
  clearOutputs(cellId: string): void
}

export interface CellContext {
  /** A read-only copy of the cell. */
  cell: Readonly<EditorCell>
  notebookId: string
  api: NotebookApi
}

export interface NotebookContext {
  notebookId: string
  api: NotebookApi
}

export interface NotebookModule {
  id: string
  cellActions?(ctx: CellContext): ReactNode
  notebookActions?(ctx: NotebookContext): ReactNode
}

let modules: NotebookModule[] = []

/** Registers a module; one with the same id replaces the earlier one. */
export function registerNotebookModule(module: NotebookModule): void {
  modules = [...modules.filter((m) => m.id !== module.id), module]
}

export function getNotebookModules(): readonly NotebookModule[] {
  return modules
}

/** For checks only. */
export function __resetNotebookModulesForTest(): void {
  modules = []
}
