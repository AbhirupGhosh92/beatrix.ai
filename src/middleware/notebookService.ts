// Notebook service: calls the private `blog` Cloud Function's `nb*` actions. This is a STUB created
// by the architect so that dependent groups compile; builder-3 replaces the whole file and keeps
// the exported signatures of getPublicNotebook and getNotebookHeaders.
import 'server-only'
import type { NotebookHeader } from '../data/notebookConfig.ts'
import type { PublicNotebook } from '../lib/notebookResponses.ts'

/** The published notebook `id`, or null for a draft, unknown or malformed id or when the feature is off. */
export async function getPublicNotebook(id: string): Promise<PublicNotebook | null> {
  void id
  return null
}

/** Headers of published notebooks, newest first; an empty list when off or on failure. */
export async function getNotebookHeaders(): Promise<NotebookHeader[]> {
  return []
}
