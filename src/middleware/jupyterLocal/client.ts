// The site server's side of the JupyterLab hand-off (design D1/D4): loopback calls to the owner's
// own JupyterLab contents API, and the push / status / pull logic over them. This file never starts a
// process and never executes notebook content; it only copies JSON between the contents API and the
// existing notebook service. It deliberately has no `server-only` import and takes every outside
// dependency as an argument, so a contract script can drive it against a stub server.
//
// The Jupyter token is read from the launcher's connection file, sent only to the loopback server in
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
  notebookFileName,
  parseConnectionFile,
} from '../../lib/jupyterLocal.ts'
import type { JupyterConnection } from '../../lib/jupyterLocal.ts'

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
const INCOMPATIBLE = `${JUPYTER_NOT_RUNNING_MESSAGE} (or it is not a compatible version)`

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
const incompatible = () => new JupyterError(503, INCOMPATIBLE)

/** 403 on a deployed environment; nothing else has happened by then (no file read, no request). */
export function assertAvailable(deps: Pick<JupyterDeps, 'env'>): void {
  if (!localHandoffAvailable(deps.env)) throw new JupyterError(403, HANDOFF_UNAVAILABLE_MESSAGE)
}

async function call(deps: JupyterDeps, conn: JupyterConnection, resource: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await deps.fetch(`${conn.url}${resource}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), Authorization: `token ${conn.token}` },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw notRunning()
  }
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await res.json()
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    // fall through
  }
  throw incompatible()
}

/** The parsed connection file when JupyterLab answers `/api/status` with the token, else null. */
async function probe(deps: JupyterDeps): Promise<JupyterConnection | null> {
  const text = await deps.readConnectionFile()
  if (text === null) return null
  const conn = parseConnectionFile(text)
  if (!conn) return null
  try {
    const res = await call(deps, conn, '/api/status')
    if (res.status !== 200) return null
    await readJson(res)
    return conn
  } catch {
    return null
  }
}

async function connect(deps: JupyterDeps): Promise<JupyterConnection> {
  assertAvailable(deps)
  const conn = await probe(deps)
  if (!conn) throw notRunning()
  return conn
}

/** `GET /api/notebooks/jupyter`: whether the hand-off is offered and whether JupyterLab answers. */
export async function jupyterAvailability(
  deps: JupyterDeps,
): Promise<{ available: boolean; running: boolean; url?: string }> {
  if (!localHandoffAvailable(deps.env)) return { available: false, running: false }
  const conn = await probe(deps)
  return conn ? { available: true, running: true, url: conn.url } : { available: true, running: false }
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
  const name = notebookFileName(stored.title, stored.id)
  if (!name) throw new JupyterError(404, 'Notebook not found.')
  return name
}

interface FileMeta {
  exists: boolean
  lastModified: string | null
}

async function fileMeta(deps: JupyterDeps, conn: JupyterConnection, name: string): Promise<FileMeta> {
  const res = await call(deps, conn, `/api/contents/${name}?content=0`)
  if (res.status === 404) return { exists: false, lastModified: null }
  if (res.status !== 200) throw incompatible()
  const model = await readJson(res)
  if (model.type !== 'notebook' || typeof model.last_modified !== 'string') throw incompatible()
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
  const res = await call(deps, conn, `/api/contents/${name}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'notebook', format: 'json', content: exportNotebook(stored.notebook) }),
  })
  if (res.status !== 200 && res.status !== 201) throw incompatible()
  const model = await readJson(res)
  const lastModified = typeof model.last_modified === 'string' ? model.last_modified : (await fileMeta(deps, conn, name)).lastModified
  if (!lastModified) throw incompatible()
  return { file: name, openUrl: `${conn.url}/lab/tree/${name}`, lastModified }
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
  const res = await call(deps, conn, `/api/contents/${name}?type=notebook&content=1&format=json`)
  if (res.status === 404) throw new JupyterError(404, 'The notebook is not in JupyterLab yet. Open it in JupyterLab first.')
  if (res.status !== 200) throw incompatible()
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max + ENVELOPE_SLACK) throw tooLarge()
  const text = await res.text()
  if (Buffer.byteLength(text) > max + ENVELOPE_SLACK) throw tooLarge()
  let model: unknown
  try {
    model = JSON.parse(text)
  } catch {
    throw incompatible()
  }
  if (typeof model !== 'object' || model === null) throw incompatible()
  const { content, last_modified: lastModified } = model as Record<string, unknown>
  if (typeof lastModified !== 'string') throw incompatible()
  // `content` goes to the existing replace path as is: the function's sanitiser decides what is kept.
  const result = await deps.replaceNotebook(id, { notebook: content, version: baseVersion })
  return { notebook: result.notebook, report: result.report, lastModified }
}
