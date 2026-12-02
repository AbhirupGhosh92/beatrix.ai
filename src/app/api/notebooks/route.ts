import { NextRequest, NextResponse } from 'next/server'
import { importNotebook, listNotebooks, notebookGuard, readImportBody } from '../../../middleware/notebookService.ts'
import { NO_STORE, failure } from '../../../middleware/routeHelpers.ts'

export async function GET(request: NextRequest) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    return NextResponse.json(await listNotebooks(guard.cookie, request.nextUrl.searchParams.get('scope')), {
      headers: NO_STORE,
    })
  } catch (err) {
    return failure(err, 'notebook list')
  }
}

/** Import a new notebook: `{ title?, notebook }`, the parsed .ipynb (sanitised again by the function). */
export async function POST(request: NextRequest) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    // Only these fields are forwarded; an owner, author or id sent by the client is never read.
    const { title, notebook } = await readImportBody(request)
    return NextResponse.json(await importNotebook(guard.cookie, { title, notebook }), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'notebook import')
  }
}
