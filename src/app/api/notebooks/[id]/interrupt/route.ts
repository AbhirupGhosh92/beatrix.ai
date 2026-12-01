import { NextRequest, NextResponse } from 'next/server'
import { runnerGuard } from '../../../../../middleware/notebookRunner/access.ts'
import { NO_STORE, failure } from '../../../../../middleware/routeHelpers.ts'

type Context = { params: Promise<{ id: string }> }

export async function POST(request: NextRequest, { params }: Context) {
  const guard = await runnerGuard(request, (await params).id)
  if (guard instanceof NextResponse) return guard
  try {
    await guard.runner.interrupt(guard.ctx)
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'notebook interrupt')
  }
}
