import { NextRequest, NextResponse } from 'next/server'
import { deleteNotebook, getNotebook, notebookGuard, readSaveBody, saveNotebook } from '../../../../middleware/notebookService.ts'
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

/** Save: `{ version, title?, description?, fileName?, cells? }`; without `cells` only the metadata changes. */
export async function PUT(request: NextRequest, { params }: Context) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    const { version, title, description, cells, fileName } = await readSaveBody(request)
    return NextResponse.json(await saveNotebook(guard.cookie, (await params).id, { version, title, description, cells, fileName: fileName as string | null | undefined }), {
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
