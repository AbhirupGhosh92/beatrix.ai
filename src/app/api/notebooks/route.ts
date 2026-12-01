import { NextRequest, NextResponse } from 'next/server'
import { listNotebooks, notebookGuard, saveNotebook } from '../../../middleware/notebookService.ts'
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

export async function POST(request: NextRequest) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    // Only these fields are forwarded; an owner or author sent by the client is never read, and a
    // create never carries an id.
    const { title, description, notebook } = await request.json()
    return NextResponse.json(await saveNotebook(guard.cookie, { title, description, notebook }), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'notebook create')
  }
}
