// Notebooks. Every call goes to the single private `blog` Cloud Function's `nb*` actions. The
// browser's session cookie is forwarded (the function verifies it and derives the author itself);
// this layer adds the config limits. Public reads (`getPublicNotebook`, `getNotebookHeaders`) send no
// cookie, keep a 30 s in-memory cache like the blog and answer null/[] while the feature is off.
import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import type { NotebookConfig, NotebookHeader } from '../data/notebookConfig.ts'
import { can, type Role } from '../lib/access.ts'
import { parseJupyterFileName } from '../lib/jupyterFileName.ts'
import { exportNotebook } from '../lib/nbformat.ts'
import {
  unwrapNotebook,
  unwrapNotebookImport,
  unwrapNotebookHeaders,
  unwrapNotebookList,
  unwrapPublicNotebook,
} from '../lib/notebookResponses.ts'
import type { NotebookImportResult, PublicNotebook, StoredNotebook } from '../lib/notebookResponses.ts'
import { CloudFunctionError, callCloudFunction } from './cloudFunctions.ts'
import { getNotebookConfig } from './notebookConfigService.ts'
import { NO_STORE, sessionCookie, unauthorized } from './routeHelpers.ts'
import { verifySession } from './sessionService.ts'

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

/** What Next.js buffers of a request body that passes through `src/proxy.ts` (proxyClientMaxBodySize). */
export const PROXY_BODY_CAP = 10 * 1024 * 1024
/** Room for the JSON envelope ({ title, version, notebook }) around a file of exactly maxImportBytes. */
const ENVELOPE_SLACK = 4096

export function fileTooLarge(maxBytes: number) {
  const mb = (maxBytes / 1_000_000).toFixed(maxBytes % 1_000_000 === 0 ? 0 : 1)
  return new CloudFunctionError(
    413,
    `The file is over the limit of ${mb} MB. In JupyterLab use Kernel > Restart Kernel and Clear Outputs, or save a lighter file, then import it again.`,
  )
}

/**
 * Reads a JSON request body under the import limit (design D6). The declared Content-Length is checked
 * before the body is read; a body that fails to parse while its length is at or over the proxy's buffer
 * was truncated, so it is reported as too large and not as a JSON error.
 */
export async function readImportBody(request: NextRequest): Promise<Record<string, unknown>> {
  const max = (await getNotebookConfig()).maxImportBytes
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max + ENVELOPE_SLACK) throw fileTooLarge(max)
  const text = await request.text()
  const length = Buffer.byteLength(text)
  if (length > max + ENVELOPE_SLACK) throw fileTooLarge(max)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    if (length >= PROXY_BODY_CAP || (Number.isFinite(declared) && declared >= PROXY_BODY_CAP)) throw fileTooLarge(max)
    throw new CloudFunctionError(400, 'The file is not valid JSON.')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CloudFunctionError(400, 'The file is not a Jupyter notebook.')
  }
  return parsed as Record<string, unknown>
}

/** Import a new notebook; only title and notebook are forwarded (never an id, owner or status). */
export async function importNotebook(
  cookie: string,
  input: { title?: unknown; notebook: unknown },
): Promise<NotebookImportResult> {
  return unwrapNotebookImport(await call<unknown>('nbImport', cookie, { title: input.title, notebook: input.notebook }))
}

/** Replace the content of the caller's own notebook; the function keeps title and description. */
export async function replaceNotebook(
  cookie: string,
  id: string,
  input: { notebook: unknown; version: unknown },
): Promise<NotebookImportResult> {
  if (!PUBLIC_ID.test(id)) throw notFound()
  return unwrapNotebookImport(
    await call<unknown>('nbImport', cookie, { id, notebook: input.notebook, version: input.version }),
  )
}

/** A blank notebook for the caller; only the optional title is forwarded. */
export async function createNotebook(cookie: string, input: { title?: unknown }): Promise<StoredNotebook> {
  return unwrapNotebook(await call<unknown>('nbCreate', cookie, { title: input.title }))
}

/** Extra room for the JSON envelope and the title, description and version around the cells of a save. */
const SAVE_SLACK = 64 * 1024

/**
 * Reads a save body ({ version, title?, description?, cells? }). The declared Content-Length is checked
 * before the body is read, against maxNotebookBytes plus 64 KB.
 */
export async function readSaveBody(request: NextRequest): Promise<Record<string, unknown>> {
  const max = (await getNotebookConfig()).maxNotebookBytes
  const tooLarge = () =>
    new CloudFunctionError(413, `The notebook is over the limit of ${max} bytes (maxNotebookBytes). Shorten the cells and save again.`)
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max + SAVE_SLACK) throw tooLarge()
  const text = await request.text()
  if (Buffer.byteLength(text) > max + SAVE_SLACK) throw tooLarge()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new CloudFunctionError(400, 'The request is not valid JSON.')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CloudFunctionError(400, 'The request is not valid.')
  }
  return parsed as Record<string, unknown>
}

/** Save: metadata and, with `cells`, the cell edits of the caller's own notebook (replaces rename). */
export async function saveNotebook(
  cookie: string,
  id: string,
  input: { version: unknown; title?: unknown; description?: unknown; cells?: unknown; fileName?: string | null },
): Promise<NotebookImportResult> {
  if (!PUBLIC_ID.test(id)) throw notFound()
  if (input.fileName !== undefined) {
    const parsed = parseJupyterFileName(input.fileName === null ? '' : input.fileName)
    if (!parsed.ok) throw new CloudFunctionError(400, parsed.reason)
  }
  return unwrapNotebookImport(
    await call<unknown>('nbSave', cookie, {
      id,
      version: input.version,
      title: input.title,
      description: input.description,
      cells: input.cells,
      fileName: input.fileName,
    }),
  )
}

/** The `.ipynb` file of the stored draft, with a file name slugified from the title. */
export async function exportNotebookFile(cookie: string, id: string): Promise<{ filename: string; body: string }> {
  const stored = await getNotebook(cookie, id)
  if (stored.legacy) {
    throw new CloudFunctionError(
      409,
      'This notebook was created with the earlier editor and cannot be exported. Import a .ipynb file first.',
    )
  }
  if (!stored.notebook) throw new CloudFunctionError(409, 'The notebook could not be read. Import the file again.')
  const slug = stored.title
    .normalize('NFKD')
    .replace(/[^\x00-\x7f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return { filename: `${slug || 'notebook'}.ipynb`, body: JSON.stringify(exportNotebook(stored.notebook), null, 1) + '\n' }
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

