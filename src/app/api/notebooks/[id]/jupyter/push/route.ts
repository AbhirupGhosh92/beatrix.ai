import { NextRequest } from 'next/server'
import { pushNotebook } from '../../../../../../middleware/jupyterLocal/client.ts'
import { jupyterRoute, smallJson } from '../../../../../../middleware/jupyterLocal/guard.ts'

type Context = { params: Promise<{ id: string }> }

/** Writes the stored draft into the local JupyterLab: `{ force? }` -> `{ file, openUrl, lastModified }`. */
export async function POST(request: NextRequest, { params }: Context) {
  return jupyterRoute(request, { post: true }, async ({ deps }) => {
    const body = await smallJson(request)
    return pushNotebook(deps, (await params).id, body.force === true)
  })
}
