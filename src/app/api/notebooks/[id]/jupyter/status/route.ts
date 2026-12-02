import { NextRequest } from 'next/server'
import { syncStatus } from '../../../../../../middleware/jupyterLocal/client.ts'
import { jupyterRoute } from '../../../../../../middleware/jupyterLocal/guard.ts'

type Context = { params: Promise<{ id: string }> }

/** `?since=<last_modified>` -> `{ running, exists, lastModified, changed }` for the notebook's local file. */
export async function GET(request: NextRequest, { params }: Context) {
  return jupyterRoute(request, { post: false }, async ({ deps }) =>
    syncStatus(deps, (await params).id, request.nextUrl.searchParams.get('since')),
  )
}
