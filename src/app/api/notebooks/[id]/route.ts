import { NextRequest, NextResponse } from 'next/server'
import { deleteNotebook, getNotebook, notebookGuard, renameNotebook } from '../../../../middleware/notebookService.ts'
import { NO_STORE, failure } from '../../../../middleware/routeHelpers.ts'

type Context = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    return NextResponse.json(await getNotebook(guard.cookie, (await params).id), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'notebook read')
  }
}

/** Rename: `{ title, description, version }` changes the metadata only, never the content. */
export async function PUT(request: NextRequest, { params }: Context) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    const { title, description, version } = await request.json()
    return NextResponse.json(await renameNotebook(guard.cookie, (await params).id, { title, description, version }), {
      headers: NO_STORE,
    })
  } catch (err) {
    return failure(err, 'notebook rename')
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    return NextResponse.json(await deleteNotebook(guard.cookie, (await params).id), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'notebook delete')
  }
}
