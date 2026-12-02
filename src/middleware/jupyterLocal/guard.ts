// Checks shared by the JupyterLab hand-off routes (design D4), in this order: availability (403 on a
// deployed site, before anything is read or requested), session with `notebook:write` and the notebook
// feature on (`notebookGuard`), loopback Host, and for a POST a JSON content type and a same-origin
// request; then the entered JupyterLab address, if the headers carry one. The notebook id is then checked by the service with the caller's cookie.
import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import {
  HANDOFF_UNAVAILABLE_MESSAGE,
  isLoopbackHost,
  isSameOrigin,
  JUPYTER_BASE_HEADER,
  JUPYTER_TOKEN_HEADER,
  localHandoffAvailable,
} from '../../lib/jupyterLocal.ts'
import { getNotebookConfig } from '../notebookConfigService.ts'
import { getNotebook, notebookGuard, replaceNotebook } from '../notebookService.ts'
import { NO_STORE, failure } from '../routeHelpers.ts'
import { JupyterError, applyEnteredEndpoint, readConnectionFileFromHome } from './client.ts'
import type { JupyterDeps } from './client.ts'

const deny = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE })

function depsFor(cookie: string): JupyterDeps {
  return {
    env: process.env,
    readConnectionFile: readConnectionFileFromHome,
    fetch: (input, init) => fetch(input, init),
    getNotebook: (id) => getNotebook(cookie, id),
    replaceNotebook: (id, input) => replaceNotebook(cookie, id, input),
    maxImportBytes: async () => (await getNotebookConfig()).maxImportBytes,
  }
}

export interface JupyterContext {
  deps: JupyterDeps
  request: NextRequest
}

/**
 * Runs `handler` after all the checks; `post` adds the content type and same-origin checks. Any error
 * becomes its own status and message (a JupyterError or a service error), never a stack or a token.
 */
export async function jupyterRoute(
  request: NextRequest,
  options: { post: boolean; /** The check route parses its own pasted address and ignores the headers. */ ignoreEndpoint?: boolean },
  handler: (ctx: JupyterContext) => Promise<unknown>,
): Promise<NextResponse> {
  try {
    if (!localHandoffAvailable(process.env)) return deny(403, HANDOFF_UNAVAILABLE_MESSAGE)
    const guard = await notebookGuard(request)
    if (guard instanceof NextResponse) return guard
    const host = request.headers.get('host')
    if (!isLoopbackHost(host)) return deny(403, HANDOFF_UNAVAILABLE_MESSAGE)
    if (options.post) {
      if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
        return deny(415, 'Content-Type must be application/json.')
      }
      if (!isSameOrigin(request.headers.get('origin'), host)) return deny(403, 'Cross-origin requests are not allowed.')
    }
    // The entered address is resolved last: after availability (403 before any header is read) and every other guard.
    const deps = options.ignoreEndpoint
      ? depsFor(guard.cookie)
      : applyEnteredEndpoint(depsFor(guard.cookie), {
          base: request.headers.get(JUPYTER_BASE_HEADER),
          token: request.headers.get(JUPYTER_TOKEN_HEADER),
          host,
        })
    const body = await handler({ deps, request })
    return NextResponse.json(body, { headers: NO_STORE })
  } catch (err) {
    if (err instanceof JupyterError) return deny(err.status, err.message)
    return failure(err, 'notebook jupyter hand-off')
  }
}

/** A small JSON request body (push `{force}`, pull `{baseVersion}`); anything else is a 400. */
export async function smallJson(request: NextRequest): Promise<Record<string, unknown>> {
  const text = await request.text()
  if (text.length > 4096) throw new JupyterError(413, 'The request is too large.')
  if (text.trim() === '') return {}
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    // fall through
  }
  throw new JupyterError(400, 'The request is not valid JSON.')
}
