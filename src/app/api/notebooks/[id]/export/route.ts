import { NextRequest, NextResponse } from 'next/server'
import { exportNotebookFile, notebookGuard } from '../../../../../middleware/notebookService.ts'
import { NO_STORE, failure } from '../../../../../middleware/routeHelpers.ts'

type Context = { params: Promise<{ id: string }> }

/** The stored draft as a standard `.ipynb` download (source and text as line lists). */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    const { filename, body } = await exportNotebookFile(guard.cookie, (await params).id)
    return new NextResponse(body, {
      status: 200,
      headers: {
        ...NO_STORE,
        'Content-Type': 'application/x-ipynb+json',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    })
  } catch (err) {
    return failure(err, 'notebook export')
  }
}
