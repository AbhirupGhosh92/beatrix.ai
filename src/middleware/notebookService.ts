// Notebooks. Every call goes to the single private `blog` Cloud Function's `nb*` actions. The
// browser's session cookie is forwarded (the function verifies it and derives the author itself);
// this layer adds the config limits. Public reads (`getPublicNotebook`, `getNotebookHeaders`) send no
// cookie, keep a 30 s in-memory cache like the blog and answer null/[] while the feature is off.
import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import type { NotebookConfig, NotebookHeader } from '../data/notebookConfig.ts'
import { can, type Role } from '../lib/access.ts'
import {
  unwrapNotebook,
  unwrapNotebookHeaders,
  unwrapNotebookList,
  unwrapPublicNotebook,
} from '../lib/notebookResponses.ts'
import type { PublicNotebook, StoredNotebook } from '../lib/notebookResponses.ts'
import { CloudFunctionError, callCloudFunction } from './cloudFunctions.ts'
import { getNotebookConfig } from './notebookConfigService.ts'
import { NO_STORE, sessionCookie, unauthorized } from './routeHelpers.ts'
import { verifySession } from './sessionService.ts'

/** The fields the client may send on save; anything else (owner, author, status) is never forwarded. */
export interface NotebookSaveInput {
  id?: unknown
  title: unknown
  description?: unknown
  notebook: unknown
  version?: unknown
}

function limits(config: NotebookConfig) {
  const { enabled, ...rest } = config
  void enabled
  return rest
}

async function call<Response>(action: string, cookie: string | null, fields: object = {}) {
  const config = await getNotebookConfig()
  return callCloudFunction<Response>('blog', {
    action,
    ...(cookie ? { cookie } : {}),
    config: limits(config),
    ...fields,
  })
}

const PUBLIC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const notFound = () => new CloudFunctionError(404, 'Notebook not found.')

/**
 * The checks every authoring route starts with: cookie, session, notebook feature on, and the role
 * holds `notebook:write`. Returns the cookie and role, or the response to send.
 */
export async function notebookGuard(request: NextRequest): Promise<{ cookie: string; role: Role } | NextResponse> {
  const cookie = sessionCookie(request)
  if (!cookie) return unauthorized('Sign-in required.')
  const session = await verifySession(cookie)
  if (!session) return unauthorized('Sign-in required.')
  if (!(await getNotebookConfig()).enabled) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE })
  }
  if (!can(session.role, 'notebook:write')) {
    return NextResponse.json({ error: 'Not allowed.' }, { status: 403, headers: NO_STORE })
  }
  return { cookie, role: session.role }
}

export async function listNotebooks(cookie: string, scope: unknown) {
  return unwrapNotebookList(await call<unknown>('nbList', cookie, { scope: scope === 'all' ? 'all' : undefined }))
}

export async function getNotebook(cookie: string, id: string): Promise<StoredNotebook> {
  if (!PUBLIC_ID.test(id)) throw notFound()
  return unwrapNotebook(await call<unknown>('nbGet', cookie, { id }))
}

export async function saveNotebook(cookie: string, input: NotebookSaveInput): Promise<StoredNotebook> {
  const { id, title, description, notebook, version } = input
  if (id !== undefined && (typeof id !== 'string' || !PUBLIC_ID.test(id))) throw notFound()
  return unwrapNotebook(await call<unknown>('nbSave', cookie, { id, title, description, notebook, version }))
}

export async function deleteNotebook(cookie: string, id: string) {
  if (!PUBLIC_ID.test(id)) throw notFound()
  return call<{ success: boolean }>('nbDelete', cookie, { id })
}

export async function publishNotebook(cookie: string, id: string, description?: unknown): Promise<StoredNotebook> {
  if (!PUBLIC_ID.test(id)) throw notFound()
  return unwrapNotebook(await call<unknown>('nbPublish', cookie, { id, description }))
}

export async function unpublishNotebook(cookie: string, id: string): Promise<StoredNotebook> {
  if (!PUBLIC_ID.test(id)) throw notFound()
  return unwrapNotebook(await call<unknown>('nbUnpublish', cookie, { id }))
}

// Public pool of published headers: kept 30 s in memory (a notebook unpublished or deleted can still
// show for up to that long, like the blog). Never holds anything beyond the header fields.
const TTL_MS = 30_000
let pool: { at: number; headers: NotebookHeader[] } | undefined
let poolInFlight: Promise<NotebookHeader[]> | undefined

/** Headers of published notebooks, newest first; an empty list when off or on failure. */
export async function getNotebookHeaders(): Promise<NotebookHeader[]> {
  try {
    if (!(await getNotebookConfig()).enabled) return []
    if (pool && Date.now() - pool.at < TTL_MS) return pool.headers
    poolInFlight ??= call<unknown>('nbHeaders', null)
      .then((response) => {
        // unwrapNotebookHeaders copies only the public fields, whatever the function returned.
        const headers = unwrapNotebookHeaders(response)
        pool = { at: Date.now(), headers }
        return headers
      })
      .finally(() => {
        poolInFlight = undefined
      })
    return await poolInFlight
  } catch (err) {
    console.error('notebook headers failed:', err)
    return []
  }
}

// Public notebook pages: a published notebook is kept 30 s in memory. Only published notebooks are
// ever stored; a draft or unknown id is a 404 from the function and is not cached.
const CACHE_MAX = 20
const cache = new Map<string, { at: number; notebook: PublicNotebook }>()

/** The published notebook `id`, or null for a draft, unknown or malformed id or when the feature is off. */
export async function getPublicNotebook(id: string): Promise<PublicNotebook | null> {
  if (!PUBLIC_ID.test(id)) return null
  if (!(await getNotebookConfig()).enabled) return null
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.notebook
  cache.delete(id)
  try {
    const notebook = unwrapPublicNotebook(await call<unknown>('nbPublicGet', null, { id }))
    for (const [key, entry] of cache) {
      if (Date.now() - entry.at >= TTL_MS) cache.delete(key)
    }
    while (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string)
    cache.set(id, { at: Date.now(), notebook })
    return notebook
  } catch (err) {
    if (err instanceof CloudFunctionError && err.status === 404) return null
    throw err
  }
}

