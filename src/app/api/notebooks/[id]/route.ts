import { NextRequest, NextResponse } from 'next/server'
import { deleteNotebook, getNotebook, notebookGuard, saveNotebook } from '../../../../middleware/notebookService.ts'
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

export async function PUT(request: NextRequest, { params }: Context) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    const { title, description, notebook, version } = await request.json()
    const id = (await params).id
    return NextResponse.json(await saveNotebook(guard.cookie, { id, title, description, notebook, version }), {
      headers: NO_STORE,
    })
  } catch (err) {
    return failure(err, 'notebook save')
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
