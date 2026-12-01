// Response shapes shared by the notebook service, the API routes, the client API and the pages.
// Owned by the architect (the contract between the groups); never contains an author email except
// in the admin-only `authorEmail` of a summary.
import type { NotebookHeader } from '../data/notebookConfig.ts'
import type { Notebook } from './notebookDoc.ts'

export type NotebookStatus = 'draft' | 'published'

/** One row of the author's list (`GET /api/notebooks`). */
export interface NotebookSummary {
  id: string
  title: string
  description: string
  status: NotebookStatus
  cellCount: number
  version: number
  createdAt: string
  updatedAt: string
  publishedAt: string | null
  /** Only in the admin's all-authors view. */
  authorEmail?: string
}

/** The author's full notebook (`GET /api/notebooks/[id]`). */
export interface StoredNotebook extends NotebookSummary {
  notebook: Notebook
}

/** What the public page reads: header fields plus the published snapshot. */
export interface PublicNotebook extends NotebookHeader {
  notebook: Notebook
}

/** `GET /api/notebooks/runner`. */
export interface RunnerStatus {
  available: boolean
  kind: 'local' | null
}
