import { NextRequest, NextResponse } from 'next/server'
import { notebookGuard, readImportBody, replaceNotebook } from '../../../../../middleware/notebookService.ts'
import { NO_STORE, failure } from '../../../../../middleware/routeHelpers.ts'

type Context = { params: Promise<{ id: string }> }

/** Replace the content by a newer file: `{ notebook, version }`; title and description are kept. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    const { notebook, version } = await readImportBody(request)
    return NextResponse.json(await replaceNotebook(guard.cookie, (await params).id, { notebook, version }), {
      headers: NO_STORE,
    })
  } catch (err) {
    return failure(err, 'notebook replace')
  }
}
