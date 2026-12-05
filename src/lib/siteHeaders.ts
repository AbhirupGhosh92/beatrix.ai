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
  /** Extra headers such as Content-Length; the security, cookie and CORS headers cannot be set here. */
  extra?: Readonly<Record<string, string>>
}

const FORBIDDEN_EXTRA =
  /^(content-security-policy|x-content-type-options|referrer-policy|permissions-policy|cache-control|content-type|set-cookie|access-control-.*|cross-origin-.*)$/i

export function hostedHeaders(input: HostedHeadersInput): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(input.extra ?? {})) {
    if (!FORBIDDEN_EXTRA.test(name)) headers[name] = value
  }
  headers['Content-Type'] = input.contentType
  headers['Content-Security-Policy'] = HOSTED_CSP
  headers['X-Content-Type-Options'] = 'nosniff'
  headers['Referrer-Policy'] = 'no-referrer'
  headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=(), payment=()'
  headers['Cache-Control'] = input.cache === 'public' ? 'public, max-age=60' : 'no-store'
  return headers
}
