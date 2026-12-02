// The site server's side of the JupyterLab hand-off (design D1/D4): loopback calls to the owner's
// own JupyterLab contents API, and the push / status / pull logic over them. This file never starts a
// process and never executes notebook content; it only copies JSON between the contents API and the
// existing notebook service. It deliberately has no `server-only` import and takes every outside
// dependency as an argument, so a contract script can drive it against a stub server.
//
// The Jupyter token comes from the launcher's connection file or from the address the owner entered (two
// request headers, re-validated here; nothing is kept between requests), sent only to the loopback server in
// an Authorization header and never placed in a returned value or an error message.
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exportNotebook } from '../../lib/nbformat.ts'
import type { ImportReport } from '../../lib/nbformat.ts'
import type { NotebookImportResult, StoredNotebook } from '../../lib/notebookResponses.ts'
import {
  CONNECTION_DIR,
  CONNECTION_FILE,
  HANDOFF_UNAVAILABLE_MESSAGE,
  JUPYTER_NOT_RUNNING_MESSAGE,
  localHandoffAvailable,
  fileNameFor,
  parseConnectionFile,
} from '../../lib/jupyterLocal.ts'
import type { JupyterSource, JupyterTarget } from '../../lib/jupyterLocal.ts'
import { ADDRESS_REASONS, endpointFromParts, parseJupyterAddress, pointsAtOwnSite } from '../../lib/jupyterAddress.ts'

export class JupyterError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface JupyterDeps {
  env: Record<string, string | undefined>
  /** The connection file's text, or null when it does not exist. Called only on a local run. */
  readConnectionFile: () => Promise<string | null>
  /** The owner-entered JupyterLab (set by `applyEnteredEndpoint`); when present it is the only one used. */
  entered?: JupyterTarget | null
  /** Parser for the entered headers; defaults to `endpointFromParts` (injectable so a script can count calls). */
  parseEndpoint?: typeof endpointFromParts
  fetch: typeof fetch
  /** The caller's own notebook (the service answers 404 for another author's id). */
  getNotebook: (id: string) => Promise<StoredNotebook>
  /** Replace through the import path (sanitiser, limits, version check) with the caller's cookie. */
  replaceNotebook: (id: string, input: { notebook: unknown; version: number }) => Promise<NotebookImportResult>
  maxImportBytes: () => Promise<number>
}

const TIMEOUT_MS = 5000
/** Room for the contents API's envelope (name, path, timestamps, format) around the notebook JSON. */
const ENVELOPE_SLACK = 4096

/** The fixed connection file in the home directory of the user running the site; null when absent. */
export async function readConnectionFileFromHome(): Promise<string | null> {
  const file = path.join(os.homedir(), CONNECTION_DIR, CONNECTION_FILE)
  try {
    const info = await fs.stat(file)
    if (!info.isFile() || info.size > 8192) return null
    return await fs.readFile(file, 'utf8')
  } catch {
    return null
  }
}

const notRunning = () => new JupyterError(503, JUPYTER_NOT_RUNNING_MESSAGE)

/** What a contents-API call returned that the site cannot use: a status, or a fixed description of the body. */
type Found = number | 'not-json' | 'not-an-object' | 'not-a-notebook-entry' | 'no-last-modified'
const FOUND_TEXT: Record<Exclude<Found, number>, string> = {
  'not-json': 'a response that is not JSON',
  'not-an-object': 'a response that is not a JSON object',
  'not-a-notebook-entry': 'a response that is not a notebook entry',
  'no-last-modified': 'a notebook entry without a modification time',
}

/**
 * A JupyterLab that answered, but not in a way the site can use. The message carries only the HTTP status
 * (or a fixed description of the body), the method and the path without its query: never the token, the
 * request body or the response body. For an entered address it names that base and gives no launcher advice.
 */
function unexpected(deps: JupyterDeps, method: string, resource: string, found: Found, reason?: string): JupyterError {
  const what = typeof found === 'number' ? `HTTP ${found}` : FOUND_TEXT[found]
  const where = `${method} ${resource.split('?')[0]}`
  const said = reason ? ` JupyterLab said: "${reason}".` : ''
  const refused =
    found === 401 || found === 403
      ? ' It refused the request: check the token in the address and that this JupyterLab accepts requests from this machine.'
      : ''
  if (deps.entered) {
    return new JupyterError(503, `The JupyterLab at ${deps.entered.url} answered ${what} to ${where}, which the site cannot use.${said}${refused}`)
  }
  return new JupyterError(
    503,
    `JupyterLab answered ${what} to ${where}, which the site cannot use.${said}${refused} If it is not running, start it with \`npm run jupyterlab\`.`,
  )
}

/** 403 on a deployed environment; nothing else has happened by then (no file read, no request). */
export function assertAvailable(deps: Pick<JupyterDeps, 'env'>): void {
  if (!localHandoffAvailable(deps.env)) throw new JupyterError(403, HANDOFF_UNAVAILABLE_MESSAGE)
}

const unreachableEntered = (conn: JupyterTarget) => new JupyterError(503, `Cannot reach the JupyterLab at ${conn.url}`)

/**
 * Resolves the owner-entered address from the two request headers, after the availability check (so a
 * deployed environment answers 403 before anything is parsed). No header: the deps are returned as they
 * are and the launcher's file applies. One header or an invalid pair: 400 with a fixed reason, never the
 * value. A base on the site's own port is refused.
 */
export function applyEnteredEndpoint(
  deps: JupyterDeps,
  input: { base: string | null; token: string | null; host: string | null },
): JupyterDeps {
  assertAvailable(deps)
  if (input.base === null && input.token === null) return deps
  const invalid = (reason: string) => new JupyterError(400, `The JupyterLab address is not valid. ${reason}`)
  if (input.base === null || input.token === null) throw invalid(ADDRESS_REASONS.empty)
  const parsed = (deps.parseEndpoint ?? endpointFromParts)(input.base, input.token)
  if (!parsed.ok) throw invalid(parsed.reason)
  if (pointsAtOwnSite(parsed.base, input.host)) throw invalid(ADDRESS_REASONS.own)
  return { ...deps, entered: { url: parsed.base, token: parsed.token } }
}

async function call(deps: JupyterDeps, conn: JupyterTarget, resource: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await deps.fetch(`${conn.url}${resource}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), Authorization: `token ${conn.token}` },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    // Never the fetch error itself: its text can carry the URL.
    throw deps.entered ? unreachableEntered(deps.entered) : notRunning()
  }
}

/**
 * Jupyter's own short reason from a 4xx JSON error body (`{"message": "..."}`), so a refusal names itself.
 * Only a plain string `message`, with control characters removed, every occurrence of the token removed and
 * at most 200 characters; anything else (other statuses, HTML, arrays, other fields, unreadable bodies) gives
 * undefined. Nothing but that one string is ever taken from a response body.
 */
export async function reasonOf(res: Response, token: string): Promise<string | undefined> {
  if (res.status < 400 || res.status >= 500) return undefined
  try {
    const value: unknown = await res.json()
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    const message = (value as Record<string, unknown>).message
    if (typeof message !== 'string') return undefined
    let text = message.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    if (token) text = text.split(token).join('')
    text = text.replace(/"/g, "'").trim().slice(0, 200)
    return text === '' ? undefined : text
  } catch {
    return undefined
  }
}

async function readJson(deps: JupyterDeps, res: Response, method: string, resource: string): Promise<Record<string, unknown>> {
  let value: unknown
  try {
    value = await res.json()
  } catch {
    throw unexpected(deps, method, resource, 'not-json')
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>
  throw unexpected(deps, method, resource, 'not-an-object')
}

/**
 * The JupyterLab to use when it answers `/api/status` with the token, else null: the entered address when
 * there is one (never the launcher's file then), otherwise the parsed connection file.
 */
async function probe(deps: JupyterDeps): Promise<{ conn: JupyterTarget; source: JupyterSource } | null> {
  let conn: JupyterTarget | null
  if (deps.entered) {
    conn = deps.entered
  } else {
    const text = await deps.readConnectionFile()
    if (text === null) return null
    conn = parseConnectionFile(text)
  }
  if (!conn) return null
  try {
    let res = await call(deps, conn, '/api/status')
    // Older servers have no /api/status: the root of the contents API answering is enough to know it runs.
    if (res.status === 404) res = await call(deps, conn, '/api/contents?content=0')
    if (res.status !== 200) return null
    await readJson(deps, res, 'GET', '/api/status')
    return { conn, source: deps.entered ? 'entered' : 'launcher' }
  } catch {
    return null
  }
}

async function connect(deps: JupyterDeps): Promise<JupyterTarget> {
  assertAvailable(deps)
  const found = await probe(deps)
  if (!found) throw deps.entered ? unreachableEntered(deps.entered) : notRunning()
  return found.conn
}

/**
 * `POST /api/notebooks/jupyter/check`: parses the pasted address, asks that JupyterLab for `/api/status`
 * with the token and answers `{ ok: true, base }`. Stores nothing; every message is fixed text or the base.
 */
export async function checkAddress(
  deps: JupyterDeps,
  address: unknown,
  host: string | null,
): Promise<{ ok: true; base: string }> {
  assertAvailable(deps)
  const parsed = parseJupyterAddress(address)
  if (!parsed.ok) throw new JupyterError(400, `The JupyterLab address is not valid. ${parsed.reason}`)
  if (pointsAtOwnSite(parsed.base, host)) {
    throw new JupyterError(400, `The JupyterLab address is not valid. ${ADDRESS_REASONS.own}`)
  }
  const target = { url: parsed.base, token: parsed.token }
  let res: Response
  try {
    res = await call({ ...deps, entered: target }, target, '/api/status')
  } catch {
    throw unreachableEntered(target)
  }
  if (res.status === 401 || res.status === 403) {
    throw new JupyterError(400, `The JupyterLab at ${target.url} did not accept the token.`)
  }
  if (res.status === 404) {
    // Older servers have no /api/status: the contents API root answering is enough.
    try {
      res = await call({ ...deps, entered: target }, target, '/api/contents?content=0')
    } catch {
      throw unreachableEntered(target)
    }
  }
  if (res.status !== 200) throw unreachableEntered(target)
  try {
    await readJson({ ...deps, entered: target }, res, 'GET', '/api/status')
  } catch {
    throw unreachableEntered(target)
  }
  return { ok: true, base: target.url }
}

/** `GET /api/notebooks/jupyter`: whether the hand-off is offered and whether JupyterLab answers. */
export async function jupyterAvailability(
  deps: JupyterDeps,
): Promise<{ available: boolean; running: boolean; source?: JupyterSource | null; url?: string }> {
  if (!localHandoffAvailable(deps.env)) return { available: false, running: false }
  const found = await probe(deps)
  if (found) return { available: true, running: true, source: found.source, url: found.conn.url }
  // An entered address that does not answer is still the one in use (no fallback to the launcher).
  if (deps.entered) return { available: true, running: false, source: 'entered', url: deps.entered.url }
  return { available: true, running: false, source: null }
}

/** The caller's own readable notebook, or the error to answer (404 other author, 409 legacy/unreadable). */
async function ownNotebook(deps: JupyterDeps, id: string): Promise<StoredNotebook & { notebook: NonNullable<StoredNotebook['notebook']> }> {
  const stored = await deps.getNotebook(id)
  if (stored.legacy || stored.unreadable || !stored.notebook) {
    throw new JupyterError(409, 'This notebook cannot be opened in JupyterLab. Import a .ipynb file first.')
  }
  return stored as StoredNotebook & { notebook: NonNullable<StoredNotebook['notebook']> }
}

function fileOf(stored: StoredNotebook): string {
  const name = fileNameFor(stored)
  if (!name) {
    // A stored name that is present but invalid is a 409; an unusable id stays a 404.
    if (stored.fileName !== undefined && stored.fileName !== null && stored.fileName !== '') {
      throw new JupyterError(409, "This notebook's file name is not valid. Choose another.")
    }
    throw new JupyterError(404, 'Notebook not found.')
  }
  return name
}

/** The name as one URL path segment (spaces and every other special character percent-encoded). */
const segment = (name: string): string => encodeURIComponent(name)

interface FileMeta {
  exists: boolean
  lastModified: string | null
}

async function fileMeta(deps: JupyterDeps, conn: JupyterTarget, name: string): Promise<FileMeta> {
  const resource = `/api/contents/${segment(name)}?content=0`
  const res = await call(deps, conn, resource)
  if (res.status === 404) return { exists: false, lastModified: null }
  if (res.status !== 200) throw unexpected(deps, 'GET', resource, res.status, await reasonOf(res, conn.token))
  const model = await readJson(deps, res, 'GET', resource)
  if (model.type !== 'notebook') throw unexpected(deps, 'GET', resource, 'not-a-notebook-entry')
  if (typeof model.last_modified !== 'string') throw unexpected(deps, 'GET', resource, 'no-last-modified')
  return { exists: true, lastModified: model.last_modified }
}

/** `POST .../jupyter/push`: write the stored draft into JupyterLab's root; refuses to overwrite without `force`. */
export async function pushNotebook(
  deps: JupyterDeps,
  id: string,
  force: boolean,
): Promise<{ file: string; openUrl: string; lastModified: string }> {
  assertAvailable(deps)
  const stored = await ownNotebook(deps, id)
  const name = fileOf(stored)
  const conn = await connect(deps)
  const meta = await fileMeta(deps, conn, name)
  if (meta.exists && !force) {
    throw new JupyterError(
      409,
      'exists: this notebook is already in JupyterLab and may hold changes that are not on the site yet.',
    )
  }
  const putResource = `/api/contents/${segment(name)}`
  const res = await call(deps, conn, putResource, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'notebook', format: 'json', content: exportNotebook(stored.notebook) }),
  })
  if (res.status !== 200 && res.status !== 201) throw unexpected(deps, 'PUT', putResource, res.status, await reasonOf(res, conn.token))
  const model = await readJson(deps, res, 'PUT', putResource)
  const lastModified = typeof model.last_modified === 'string' ? model.last_modified : (await fileMeta(deps, conn, name)).lastModified
  if (!lastModified) throw unexpected(deps, 'PUT', putResource, 'no-last-modified')
  return { file: name, openUrl: `${conn.url}/lab/tree/${segment(name)}`, lastModified }
}

/** `GET .../jupyter/status`: `changed` is true when the file exists and its time differs from `since` (or none given). */
export async function syncStatus(
  deps: JupyterDeps,
  id: string,
  since: string | null,
): Promise<{ running: boolean; exists: boolean; lastModified: string | null; changed: boolean }> {
  assertAvailable(deps)
  const stored = await ownNotebook(deps, id)
  const name = fileOf(stored)
  const conn = await connect(deps)
  const meta = await fileMeta(deps, conn, name)
  return {
    running: true,
    exists: meta.exists,
    lastModified: meta.lastModified,
    changed: meta.exists && meta.lastModified !== since,
  }
}

/**
 * `POST .../jupyter/pull`: read the file, bound its size by `maxImportBytes` before parsing, and replace
 * the site notebook through the import path. A rejection keeps the previous content (the replace is
 * atomic in the function) and carries the sanitiser's message.
 */
export async function pullNotebook(
  deps: JupyterDeps,
  id: string,
  baseVersion: unknown,
): Promise<{ notebook: StoredNotebook; report: ImportReport; lastModified: string }> {
  assertAvailable(deps)
  if (typeof baseVersion !== 'number' || !Number.isInteger(baseVersion) || baseVersion < 0) {
    throw new JupyterError(400, 'baseVersion must be the notebook version last synced.')
  }
  const stored = await ownNotebook(deps, id)
  if (stored.version !== baseVersion) {
    throw new JupyterError(
      409,
      'The notebook changed on the site since the last sync. Use the JupyterLab version or overwrite JupyterLab with the site version.',
    )
  }
  const name = fileOf(stored)
  const conn = await connect(deps)
  const max = await deps.maxImportBytes()
  const tooLarge = () => {
    const mb = (max / 1_000_000).toFixed(max % 1_000_000 === 0 ? 0 : 1)
    return new JupyterError(
      413,
      `The file is over the limit of ${mb} MB (maxImportBytes). In JupyterLab use Kernel > Restart Kernel and Clear Outputs, then save again.`,
    )
  }
  const pullResource = `/api/contents/${segment(name)}?type=notebook&content=1`
  const res = await call(deps, conn, pullResource)
  if (res.status === 404) throw new JupyterError(404, 'The notebook is not in JupyterLab yet. Open it in JupyterLab first.')
  if (res.status !== 200) throw unexpected(deps, 'GET', pullResource, res.status, await reasonOf(res, conn.token))
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max + ENVELOPE_SLACK) throw tooLarge()
  const text = await res.text()
  if (Buffer.byteLength(text) > max + ENVELOPE_SLACK) throw tooLarge()
  let model: unknown
  try {
    model = JSON.parse(text)
  } catch {
    throw unexpected(deps, 'GET', pullResource, 'not-json')
  }
  if (typeof model !== 'object' || model === null) throw unexpected(deps, 'GET', pullResource, 'not-an-object')
  const { content, last_modified: lastModified } = model as Record<string, unknown>
  if (typeof lastModified !== 'string') throw unexpected(deps, 'GET', pullResource, 'no-last-modified')
  // `content` goes to the existing replace path as is: the function's sanitiser decides what is kept.
  const result = await deps.replaceNotebook(id, { notebook: content, version: baseVersion })
  return { notebook: result.notebook, report: result.report, lastModified }
}
