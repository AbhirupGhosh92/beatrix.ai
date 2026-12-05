// Static sites (OpenSpec change static-sites, issue #161, decision D2): the one place that builds the
// response headers of hosted content. A hosted body is never returned without these. The `sandbox`
// policy has no `allow-same-origin`, so the browser gives the document an opaque origin: it cannot
// read this site's cookies, storage or authenticated API, whether it is opened directly or framed.

/** The `sandbox` attribute of the wrapper's iframe: the same flags as the header, and nothing else. */
export const HOSTED_SANDBOX = 'allow-scripts allow-modals'

export const HOSTED_CSP = `sandbox ${HOSTED_SANDBOX}; frame-ancestors 'self'`

export interface HostedHeadersInput {
  contentType: string
  cache: 'public' | 'none'
  /** Only Content-Length (digits) is accepted; every other name is dropped. */
  extra?: Readonly<Record<string, string>>
}

/** The only extra header a caller may add: Content-Length, written exactly like that, with digits only. */
const ALLOWED_EXTRA = 'content-length'
const DIGITS = /^[0-9]{1,15}$/

export function hostedHeaders(input: HostedHeadersInput): Record<string, string> {
  const headers: Record<string, string> = {}
  // An allowlist, not a denylist: every other name (X-Frame-Options, Refresh, Link, Content-Disposition,
  // Service-Worker-Allowed, Clear-Site-Data, names with whitespace or newlines, ...) is dropped.
  for (const [name, value] of Object.entries(input.extra ?? {})) {
    if (name.toLowerCase() === ALLOWED_EXTRA && DIGITS.test(value)) headers['Content-Length'] = value
  }
  headers['Content-Type'] = input.contentType
  headers['Content-Security-Policy'] = HOSTED_CSP
  headers['X-Content-Type-Options'] = 'nosniff'
  headers['Referrer-Policy'] = 'no-referrer'
  headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=(), payment=()'
  headers['Cache-Control'] = input.cache === 'public' ? 'public, max-age=60' : 'no-store'
  return headers
}
