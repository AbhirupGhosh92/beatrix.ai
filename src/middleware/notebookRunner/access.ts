// Checks shared by the notebook runner routes, in the order design D7 and task 4.4 require.
import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import { can } from '../../lib/access.ts'
import { isLoopbackHost, isSameOrigin, RUNNER_UNAVAILABLE_MESSAGE } from '../../lib/notebookRunnerEnv.ts'
import type { NotebookConfig } from '../../data/notebookConfig.ts'
import { getNotebookConfig } from '../notebookConfigService.ts'
import { getNotebook } from '../notebookService.ts'
import { CloudFunctionError } from '../cloudFunctions.ts'
import { NO_STORE, failure, sessionCookie, unauthorized } from '../routeHelpers.ts'
import { verifySession, type Session } from '../sessionService.ts'
import { getRunner } from './index.ts'
import { RunnerError, type NotebookRunner, type RunContext } from './types.ts'

const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/
const DRAFT_PREFIX = 'draft-'

const deny = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE })

/**
 * The id must be a safe id the caller owns. A client-generated `draft-` id (a notebook not saved yet)
 * has nothing to look up and is namespaced by the verified email, so it is the caller's own kernel.
 * Throws RunnerError(404) otherwise.
 */
export async function assertNotebookAccess(cookie: string, id: string): Promise<void> {
  if (!SAFE_ID.test(id)) throw new RunnerError(404, 'Not found.')
  if (id.startsWith(DRAFT_PREFIX)) return
  // A saved notebook must be the caller's (the function answers 404 for another author's id).
  try {
    await getNotebook(cookie, id)
  } catch (err) {
    if (err instanceof CloudFunctionError && err.status === 404) throw new RunnerError(404, 'Not found.')
    throw err
  }
}

export interface RunnerGuard {
  session: Session
  runner: NotebookRunner
  config: NotebookConfig
  ctx: RunContext
}

/**
 * Runs the checks for a run/interrupt/restart POST: session, notebook:write, feature on, runner available
 * (nothing executes otherwise), loopback host, JSON content type, same-origin, then the id. Returns the
 * pieces the handler needs or the response to send.
 */
export async function runnerGuard(request: NextRequest, id: string): Promise<RunnerGuard | NextResponse> {
  try {
    const session = await requireWriter(request)
    if (session instanceof NextResponse) return session
    const config = await getNotebookConfig()
    if (!config.enabled) return deny(404, 'Not found.')
    const runner = await getRunner()
    if (!runner) return deny(403, RUNNER_UNAVAILABLE_MESSAGE)
    const host = request.headers.get('host')
    if (!isLoopbackHost(host)) return deny(403, RUNNER_UNAVAILABLE_MESSAGE)
    if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
      return deny(415, 'Content-Type must be application/json.')
    }
    if (!isSameOrigin(request.headers.get('origin'), host)) return deny(403, 'Cross-origin requests are not allowed.')
    await assertNotebookAccess(sessionCookie(request) ?? '', id)
    return { session, runner, config, ctx: { email: session.email, notebookId: id } }
  } catch (err) {
    if (err instanceof RunnerError) return deny(err.status, err.message)
    return failure(err, 'notebook runner')
  }
}

/** Verified session holding notebook:write, or the 401/403 response. */
export async function requireWriter(request: NextRequest): Promise<Session | NextResponse> {
  const cookie = sessionCookie(request)
  if (!cookie) return unauthorized('Sign-in required.')
  const session = await verifySession(cookie)
  if (!session) return unauthorized('Sign-in required.')
  if (!can(session.role, 'notebook:write')) return deny(403, 'Not allowed.')
  return session
}

export { deny }
