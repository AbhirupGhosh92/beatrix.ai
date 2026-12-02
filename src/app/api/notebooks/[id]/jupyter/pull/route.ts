import { NextRequest } from 'next/server'
import { pullNotebook } from '../../../../../../middleware/jupyterLocal/client.ts'
import { jupyterRoute, smallJson } from '../../../../../../middleware/jupyterLocal/guard.ts'

type Context = { params: Promise<{ id: string }> }

/** Replaces the site notebook by the local file: `{ baseVersion }` -> `{ notebook, report, lastModified }`. */
export async function POST(request: NextRequest, { params }: Context) {
  return jupyterRoute(request, { post: true }, async ({ deps }) => {
    const body = await smallJson(request)
    return pullNotebook(deps, (await params).id, body.baseVersion)
  })
}
