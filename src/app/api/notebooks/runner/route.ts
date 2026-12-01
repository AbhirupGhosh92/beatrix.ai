import { NextRequest, NextResponse } from 'next/server'
import { isLoopbackHost } from '../../../../lib/notebookRunnerEnv.ts'
import { requireWriter } from '../../../../middleware/notebookRunner/access.ts'
import { getRunner } from '../../../../middleware/notebookRunner/index.ts'
import { NO_STORE, failure } from '../../../../middleware/routeHelpers.ts'

/** Whether this server can run code. The page shows run controls only when `available` is true. */
export async function GET(request: NextRequest) {
  try {
    const session = await requireWriter(request)
    if (session instanceof NextResponse) return session
    const runner = isLoopbackHost(request.headers.get('host')) ? await getRunner() : null
    return NextResponse.json({ available: runner !== null, kind: runner?.kind ?? null }, { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'notebook runner status')
  }
}
