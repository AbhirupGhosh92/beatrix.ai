import { NextRequest, NextResponse } from 'next/server'
import { localHandoffAvailable } from '../../../../lib/jupyterLocal.ts'
import { jupyterAvailability } from '../../../../middleware/jupyterLocal/client.ts'
import { jupyterRoute } from '../../../../middleware/jupyterLocal/guard.ts'
import { NO_STORE } from '../../../../middleware/routeHelpers.ts'

/** `{ available, running, url? }`: whether the local JupyterLab hand-off is offered and answers (no token). */
export async function GET(request: NextRequest) {
  // On a deployed site nothing is read or asked: the answer is a fixed "not available".
  if (!localHandoffAvailable(process.env)) {
    return NextResponse.json({ available: false, running: false }, { headers: NO_STORE })
  }
  return jupyterRoute(request, { post: false }, ({ deps }) => jupyterAvailability(deps))
}
