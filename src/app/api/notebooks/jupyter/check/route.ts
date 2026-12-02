import { NextRequest } from 'next/server'
import { checkAddress } from '../../../../../middleware/jupyterLocal/client.ts'
import { jupyterRoute, smallJson } from '../../../../../middleware/jupyterLocal/guard.ts'

/** `{ address }` -> `{ ok: true, base }` after JupyterLab answered with the token; stores and returns no token. */
export async function POST(request: NextRequest) {
  return jupyterRoute(request, { post: true, ignoreEndpoint: true }, async ({ deps }) => {
    const body = await smallJson(request)
    return checkAddress(deps, body.address, request.headers.get('host'))
  })
}
