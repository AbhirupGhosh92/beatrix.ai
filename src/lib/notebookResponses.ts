// Response shapes shared by the notebook service, the API routes, the client API and the pages.
// Owned by the architect (the contract between the groups); never contains an author email except
// in the admin-only `authorEmail` of a summary.
import type { NotebookHeader } from '../data/notebookConfig.ts'
import { parseStoredNotebook } from './nbformat.ts'
import type { ImportReport, NbNotebook } from './nbformat.ts'

export type { ImportReport, NbNotebook }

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
  /** True for a notebook created by the first version's editor (no nbformat content); see design D8a. */
  legacy?: boolean
  /** The chosen file name in a local JupyterLab (author's view only); absent = the automatic name. */
  fileName?: string
  /** Only in the admin's all-authors view. */
  authorEmail?: string
}

/** The author's full notebook (`GET /api/notebooks/[id]`). */
export interface StoredNotebook extends NotebookSummary {
  /** Absent for a legacy notebook (see `legacy`) and for one whose stored object cannot be read. */
  notebook?: NbNotebook
  /** True when the stored draft could not be read; the author can replace it by importing again. */
  unreadable?: boolean
}

/** Answer of an import or a replace: the stored notebook and what the sanitiser did. */
export interface NotebookImportResult {
  notebook: StoredNotebook
  report: ImportReport
}

/** Answer of a save: the stored notebook and the report of the cell edits (zeros for a metadata-only save). */
export type NotebookSaveResult = NotebookImportResult

/** Body of `PUT /api/notebooks/[id]`; `cells` is absent for a metadata-only save. */
export interface NotebookSavePayload {
  version: number
  title?: string
  description?: string
  /** Absent = unchanged, null or '' = automatic name, text = the chosen name (validated by the function). */
  fileName?: string | null
}

/** What the public page reads: header fields plus the published snapshot. */
export interface PublicNotebook extends NotebookHeader {
  notebook: NbNotebook
}

// The `blog` Cloud Function wraps its notebook answers ({ notebook }, { notebooks }, { headers }); the
// site's API returns the flat shapes above. These pure helpers unwrap AND check the shape, copying
// only whitelisted fields, so a contract mismatch throws loudly and nothing private can leak through.
type Wrapped = Record<string, unknown>

function field(response: unknown, key: string, label: string): unknown {
  if (typeof response !== 'object' || response === null || !(key in response)) {
    throw new Error(`blog function: "${label}" response has no "${key}" field`)
  }
  return (response as Wrapped)[key]
}

function summaryOf(raw: Wrapped): NotebookSummary {
  const out: NotebookSummary = {
    id: raw.id as string,
    title: raw.title as string,
    description: raw.description as string,
    status: raw.status === 'published' ? 'published' : 'draft',
    cellCount: raw.cellCount as number,
    version: raw.version as number,
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
    publishedAt: (raw.publishedAt as string | null) ?? null,
  }
  if (raw.legacy === true) out.legacy = true
  if (typeof raw.fileName === 'string' && raw.fileName !== '') out.fileName = raw.fileName
  if (typeof raw.authorEmail === 'string') out.authorEmail = raw.authorEmail
  return out
}

export function unwrapNotebookList(response: unknown): { notebooks: NotebookSummary[]; canSeeAll: boolean } {
  const list = field(response, 'notebooks', 'nbList')
  if (!Array.isArray(list)) throw new Error('blog function: "notebooks" is not a list')
  return {
    notebooks: list.map((n) => summaryOf(n as Wrapped)),
    canSeeAll: (response as Wrapped).canSeeAll === true,
  }
}

export function unwrapNotebook(response: unknown): StoredNotebook {
  const raw = field(response, 'notebook', 'nbGet/nbImport')
  if (typeof raw !== 'object' || raw === null || typeof (raw as Wrapped).id !== 'string') {
    throw new Error('blog function: "notebook" is not a notebook')
  }
  const r = raw as Wrapped
  const out: StoredNotebook = summaryOf(r)
  if (r.notebook !== undefined && r.notebook !== null) out.notebook = parseStoredNotebook(r.notebook)
  if (r.unreadable === true) out.unreadable = true
  return out
}

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** Unwraps an nbImport answer: the stored notebook plus a report copied field by field. */
export function unwrapNotebookImport(response: unknown): NotebookImportResult {
  const raw = field(response, 'report', 'nbImport') as Wrapped | null
  const removedTypes = Array.isArray(raw?.removedTypes)
    ? (raw.removedTypes as unknown[]).filter((t): t is string => typeof t === 'string')
    : []
  return {
    notebook: unwrapNotebook(response),
    report: {
      cells: num(raw?.cells),
      outputsKept: num(raw?.outputsKept),
      outputsRemoved: num(raw?.outputsRemoved),
      outputsCut: num(raw?.outputsCut),
      imagesRemoved: num(raw?.imagesRemoved),
      removedTypes,
    },
  }
}

export function unwrapNotebookHeaders(response: unknown): NotebookHeader[] {
  const headers = field(response, 'headers', 'nbHeaders')
  if (!Array.isArray(headers)) throw new Error('blog function: "headers" is not a list')
  return headers.map(({ id, title, description, publishedAt, authorName }) => ({
    id,
    title,
    description,
    publishedAt,
    authorName,
  }))
}

export function unwrapPublicNotebook(response: unknown): PublicNotebook {
  const raw = field(response, 'notebook', 'nbPublicGet')
  if (typeof raw !== 'object' || raw === null || typeof (raw as Wrapped).id !== 'string') {
    throw new Error('blog function: "notebook" is not a notebook')
  }
  const { id, title, description, publishedAt, authorName, notebook } = raw as Wrapped
  return {
    id: id as string,
    title: title as string,
    description: description as string,
    publishedAt: publishedAt as string,
    authorName: authorName as string,
    notebook: parseStoredNotebook(notebook),
  }
}
