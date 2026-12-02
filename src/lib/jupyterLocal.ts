// Local JupyterLab hand-off (OpenSpec change `jupyterlab-local-sync`, design D1/D4). Pure functions:
// the decision whether a hand-off is offered comes from the server's own environment, never from a
// request header (the Host check can only narrow it further). Imports only the pure file-name validator,
// so a contract script can run it directly.
import { parseJupyterFileName } from './jupyterFileName.ts'

/** Cloud Run / App Hosting set these; any one of them means a deployed site. */
export const CLOUD_RUN_MARKERS = ['K_SERVICE', 'K_REVISION', 'K_CONFIGURATION'] as const

/** The message every refused hand-off request answers on a deployed site. */
export const HANDOFF_UNAVAILABLE_MESSAGE = 'The JupyterLab hand-off is available only on a local run of the site.'
export const JUPYTER_NOT_RUNNING_MESSAGE = 'JupyterLab is not running. Start it with `npm run jupyterlab`.'

/** Directory and file name of the connection file the launcher writes in the user's home directory. */
export const CONNECTION_DIR = '.beatrix-notebooks'
export const CONNECTION_FILE = 'jupyter.json'

type Env = Record<string, string | undefined>

/** True only for a local development server: NODE_ENV is exactly `development` and no Cloud Run marker is set. */
export function localHandoffAvailable(env: Env): boolean {
  if (env.NODE_ENV !== 'development') return false
  return !CLOUD_RUN_MARKERS.some((name) => Boolean(env[name]))
}

/** `localhost`, `127.0.0.1` or `[::1]`, with an optional numeric port; nothing else. */
export function isLoopbackHost(host: string | null | undefined): boolean {
  if (!host) return false
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(host)
}

/** An absent Origin passes (non-browser clients); a present one must name the request's own host. */
export function isSameOrigin(origin: string | null | undefined, host: string | null | undefined): boolean {
  if (origin === null || origin === undefined) return true
  if (!host) return false
  try {
    const url = new URL(origin)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.host === host
  } catch {
    return false
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const SAFE_FILE = /^[a-z0-9-]{0,40}__[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.ipynb$/

/** `[a-z0-9-]{0,40}` from a title: ASCII letters and digits only, runs of anything else become one dash. */
export function slugOf(title: unknown): string {
  const text = typeof title === 'string' ? title : ''
  return text
    .normalize('NFKD')
    .replace(/[^\x00-\x7f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '')
}

/**
 * The one local file name of a notebook: `<slug>__<uuid>.ipynb`, a single path segment. Null when the id
 * is not a lowercase UUID. The slug is `notebook` for a title with nothing usable in it.
 */
export function notebookFileName(title: unknown, id: unknown): string | null {
  if (typeof id !== 'string' || !UUID.test(id)) return null
  return `${slugOf(title) || 'notebook'}__${id}.ipynb`
}

/** A chosen name is valid only when it is already in the normalised form `parseJupyterFileName` produces. */
function isChosenName(name: unknown): name is string {
  if (typeof name !== 'string' || name === '') return false
  const parsed = parseJupyterFileName(name)
  return parsed.ok && parsed.name === name
}

/** True for the automatic names `notebookFileName` produces and for a valid chosen name (one path segment). */
export function isSafeNotebookFileName(name: string): boolean {
  return SAFE_FILE.test(name) || isChosenName(name)
}

/**
 * The local file name of a stored notebook: its chosen `fileName` when valid unchanged, the automatic name
 * when none is chosen (absent, null or empty), and null when a stored name is present but not valid.
 */
export function fileNameFor(stored: { title: unknown; id: unknown; fileName?: unknown }): string | null {
  const chosen = stored.fileName
  if (chosen === undefined || chosen === null || chosen === '') return notebookFileName(stored.title, stored.id)
  return isChosenName(chosen) ? chosen : null
}

/** The two request headers that carry an owner-entered JupyterLab address (`jupyterlab-endpoint`, design D1). */
export const JUPYTER_BASE_HEADER = 'x-jupyter-base'
export const JUPYTER_TOKEN_HEADER = 'x-jupyter-token'

/** Where the server talks to JupyterLab: the entered address or the launcher's connection file. */
export interface JupyterTarget {
  /** The Jupyter base: `http://localhost:<port>` (or 127.0.0.1, [::1]) plus an optional base path. */
  url: string
  token: string
}

/** Which source a status answer used: the address the owner entered, the launcher's file, or none. */
export type JupyterSource = 'entered' | 'launcher'

export interface JupyterConnection extends JupyterTarget {
  pid: number
  root: string
  startedAt: string
}

const TOKEN = /^[A-Za-z0-9_-]{16,128}$/

/**
 * Parses the launcher's connection file. Anything that does not match the contract exactly is refused
 * (null): a URL that is not http on localhost/127.0.0.1 with a port, any path, query or credentials, a
 * token outside `[A-Za-z0-9_-]{16,128}`, or a field of the wrong type.
 */
export function parseConnectionFile(text: string): JupyterConnection | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const { url, token, pid, root, startedAt } = raw as Record<string, unknown>
  if (typeof url !== 'string' || typeof token !== 'string' || typeof root !== 'string' || typeof startedAt !== 'string') {
    return null
  }
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null
  if (!TOKEN.test(token) || root.length === 0 || root.includes('\0')) return null
  const match = /^http:\/\/(localhost|127\.0\.0\.1):(\d{1,5})\/?$/.exec(url)
  if (!match) return null
  const port = Number(match[2])
  if (port < 1 || port > 65535) return null
  return { url: `http://${match[1]}:${port}`, token, pid, root, startedAt }
}
