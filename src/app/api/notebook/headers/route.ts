import { NextResponse } from 'next/server'
import { getNotebookHeaders } from '../../../../middleware/notebookService.ts'
import { NO_STORE } from '../../../../middleware/routeHelpers.ts'

/**
 * Public: the headers of published notebooks (id, title, description, publishedAt, authorName only),
 * newest first. Never an error to the visitor: off, empty or failing all answer an empty list.
 */
export async function GET() {
  return NextResponse.json(await getNotebookHeaders(), { headers: NO_STORE })
}
