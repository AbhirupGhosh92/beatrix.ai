import { NextRequest, NextResponse } from 'next/server'
import { createNotebook, notebookGuard } from '../../../../middleware/notebookService.ts'
import { NO_STORE, failure } from '../../../../middleware/routeHelpers.ts'

/** Create a blank notebook: `{ title? }`. Only the title is forwarded; the body is tiny by design. */
export async function POST(request: NextRequest) {
  try {
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    let title: unknown
    const text = await request.text()
    if (text.length > 4096) return NextResponse.json({ error: 'The request is too large.' }, { status: 413, headers: NO_STORE })
    if (text.trim() !== '') {
      try {
        title = (JSON.parse(text) as { title?: unknown } | null)?.title
      } catch {
        return NextResponse.json({ error: 'The request is not valid JSON.' }, { status: 400, headers: NO_STORE })
      }
    }
    return NextResponse.json(await createNotebook(guard.cookie, { title }), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'notebook create')
  }
}
