// Owner-entered JupyterLab address (OpenSpec change `jupyterlab-endpoint`, design D2). Pure: no React, no
// Node imports, so the browser and the server run the same parser and a contract script can import it.
// Every refusal is a FIXED reason string; no reason ever contains the input or any part of it (the input
// carries the token).

export const MAX_ADDRESS_LENGTH = 2000

/** The page segments of JupyterLab and its classic UIs; the Jupyter base is the path before the first. */
const PAGE_SEGMENTS = new Set(['lab', 'tree', 'notebooks', 'edit', 'doc', 'workspaces', 'retro', 'voila'])
const TOKEN = /^[A-Za-z0-9._~-]{8,256}$/
const BASE_PATH = /^(\/[A-Za-z0-9._~-]+)+$/

export const ADDRESS_REASONS = {
  empty: 'The address is empty or too long.',
  chars: 'The address contains characters that are not allowed.',
  scheme: 'The address must start with http:// or https://.',
  userinfo: 'The address must not contain a user name or a password.',
  host: 'Only a JupyterLab on this computer is allowed: use localhost, 127.0.0.1 or [::1].',
  port: 'The port in the address is not valid.',
  path: 'The path in the address is not valid.',
  noToken: 'Add ?token=... from your JupyterLab URL.',
  badToken: 'The token is not in a format JupyterLab uses.',
  own: 'The address points at this site itself. Use the port of your JupyterLab.',
} as const

export type JupyterAddressResult = { ok: true; base: string; token: string } | { ok: false; reason: string }

const fail = (reason: string): JupyterAddressResult => ({ ok: false, reason })

/** Parses the pasted text into the Jupyter base address and token; see the module comment. */
export function parseJupyterAddress(input: unknown): JupyterAddressResult {
  if (typeof input !== 'string') return fail(ADDRESS_REASONS.empty)
  const text = input.trim()
  if (text.length === 0 || text.length > MAX_ADDRESS_LENGTH) return fail(ADDRESS_REASONS.empty)
  // Whitespace inside the text (the URL parser would silently strip tabs and newlines), control characters
  // and backslashes (the URL parser reads them as slashes).
  if (/[\s\u0000-\u001f\u007f-\u009f\\]/.test(text)) return fail(ADDRESS_REASONS.chars)
  const scheme = /^(https?):\/\//i.exec(text)
  if (!scheme) return fail(ADDRESS_REASONS.scheme)
  const rest = text.slice(scheme[0].length)
  const hashAt = rest.indexOf('#')
  const noFragment = hashAt === -1 ? rest : rest.slice(0, hashAt)
  const queryAt = noFragment.indexOf('?')
  const beforeQuery = queryAt === -1 ? noFragment : noFragment.slice(0, queryAt)
  const query = queryAt === -1 ? '' : noFragment.slice(queryAt + 1)
  const slashAt = beforeQuery.indexOf('/')
  const authority = slashAt === -1 ? beforeQuery : beforeQuery.slice(0, slashAt)
  const rawPath = slashAt === -1 ? '' : beforeQuery.slice(slashAt)

  // The host is judged on the RAW text: the URL parser would turn 2130706433 or 0x7f.1 into 127.0.0.1.
  if (authority.includes('@')) return fail(ADDRESS_REASONS.userinfo)
  const hostMatch = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i.exec(authority)
  if (!hostMatch) return fail(ADDRESS_REASONS.host)
  const host = hostMatch[1].toLowerCase()
  let port = ''
  if (hostMatch[2] !== undefined) {
    const n = Number(hostMatch[2])
    if (n < 1 || n > 65535) return fail(ADDRESS_REASONS.port)
    port = `:${n}`
  }

  // Path: everything before the first JupyterLab page segment is the base.
  const segments = rawPath === '' ? [] : rawPath.slice(1).split('/')
  const baseSegments: string[] = []
  for (const segment of segments) {
    if (PAGE_SEGMENTS.has(segment)) break
    baseSegments.push(segment)
  }
  while (baseSegments.length > 0 && baseSegments[baseSegments.length - 1] === '') baseSegments.pop()
  const basePath = baseSegments.length === 0 ? '' : `/${baseSegments.join('/')}`
  if (basePath !== '') {
    if (baseSegments.some((s) => s === '.' || s === '..' || s === '')) return fail(ADDRESS_REASONS.path)
    if (!BASE_PATH.test(basePath)) return fail(ADDRESS_REASONS.path)
  }

  // Token: exactly one `token` parameter; every other parameter is ignored and never forwarded.
  const tokens = new URLSearchParams(query).getAll('token')
  if (tokens.length === 0 || tokens[0] === '') return fail(ADDRESS_REASONS.noToken)
  if (tokens.length > 1 || !TOKEN.test(tokens[0])) return fail(ADDRESS_REASONS.badToken)

  return { ok: true, base: `${scheme[1].toLowerCase()}://${host}${port}${basePath}`, token: tokens[0] }
}

/**
 * Re-validates an already split base and token (the two request headers) with the same parser: the pair
 * must parse and the parsed base must equal the given one exactly.
 */
export function endpointFromParts(base: unknown, token: unknown): JupyterAddressResult {
  if (typeof base !== 'string' || typeof token !== 'string') return fail(ADDRESS_REASONS.empty)
  if (/[?#]/.test(base)) return fail(ADDRESS_REASONS.chars)
  if (!TOKEN.test(token)) return fail(ADDRESS_REASONS.badToken)
  const parsed = parseJupyterAddress(`${base}/?token=${token}`)
  if (!parsed.ok) return parsed
  return parsed.base === base ? parsed : fail(ADDRESS_REASONS.path)
}

/** The explicit or scheme-default port of a parsed base. */
function portOf(base: string): number {
  const match = /^(https?):\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?/.exec(base)
  if (!match) return -1
  return match[2] ? Number(match[2]) : match[1] === 'https' ? 443 : 80
}

/** True when the base uses the same port as the site's own `Host` header (the endpoint would be the site). */
export function pointsAtOwnSite(base: string, hostHeader: string | null | undefined): boolean {
  if (!hostHeader) return false
  const m = /:(\d{1,5})$/.exec(hostHeader)
  const own = m ? Number(m[1]) : 80
  return portOf(base) === own
}
