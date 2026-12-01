import { NextRequest, NextResponse } from 'next/server'
import { notebookGuard, publishNotebook, unpublishNotebook } from '../../../../../middleware/notebookService.ts'
import { NO_STORE, failure } from '../../../../../middleware/routeHelpers.ts'

type Context = { params: Promise<{ id: string }> }

/** Publish the SAVED draft; an optional `description` (the public list text) is saved with it. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    const body = await request.json().catch(() => ({}))
    return NextResponse.json(await publishNotebook(guard.cookie, (await params).id, body?.description), {
      headers: NO_STORE,
    })
  } catch (err) {
    return failure(err, 'notebook publish')
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    return NextResponse.json(await unpublishNotebook(guard.cookie, (await params).id), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'notebook unpublish')
  }
}
