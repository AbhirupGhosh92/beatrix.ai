import { NextRequest, NextResponse } from 'next/server'
import { CELL_ID } from '../../../../../lib/notebookDoc.ts'
import { deny, runnerGuard } from '../../../../../middleware/notebookRunner/access.ts'
import { RunnerError } from '../../../../../middleware/notebookRunner/types.ts'
import { NO_STORE, failure } from '../../../../../middleware/routeHelpers.ts'

type Context = { params: Promise<{ id: string }> }

export async function POST(request: NextRequest, { params }: Context) {
  const guard = await runnerGuard(request, (await params).id)
  if (guard instanceof NextResponse) return guard
  const { runner, config, ctx } = guard
  try {
    const body: unknown = await request.json().catch(() => null)
    const { cellId, code } = (body && typeof body === 'object' ? body : {}) as { cellId?: unknown; code?: unknown }
    if (typeof cellId !== 'string' || !CELL_ID.test(cellId)) return deny(400, 'A valid cellId is required.')
    if (typeof code !== 'string') return deny(400, 'code must be text.')
    if ([...code].length > config.maxCellSourceLength) {
      return deny(413, `The cell is over the limit of ${config.maxCellSourceLength} characters.`)
    }
    const result = await runner.run(ctx, {
      cellId,
      code,
      timeoutMs: config.runTimeoutSeconds * 1000,
      maxKernels: config.maxKernels,
      limits: {
        maxOutputTextBytes: config.maxOutputTextBytes,
        maxImageBytes: config.maxImageBytes,
        maxImagesPerCell: config.maxImagesPerCell,
        maxTableRows: config.maxTableRows,
        maxTableColumns: config.maxTableColumns,
      },
    })
    return NextResponse.json(result, { headers: NO_STORE })
  } catch (err) {
    if (err instanceof RunnerError) return deny(err.status, err.message)
    return failure(err, 'notebook run')
  }
}
