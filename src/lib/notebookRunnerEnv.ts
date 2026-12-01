// Where code may run (OpenSpec change `notebooks`, design D7). Pure functions: the decision comes from
// the server's own environment and platform, never from a request header (the Host check can only
// narrow it further). Imports nothing, so a contract script can run it directly.

/** Cloud Run / App Hosting set these; any one of them means a deployed site. */
export const CLOUD_RUN_MARKERS = ['K_SERVICE', 'K_REVISION', 'K_CONFIGURATION'] as const

/** The message every refused run/interrupt/restart answers. */
export const RUNNER_UNAVAILABLE_MESSAGE = 'Running code is available only on a local run of the site.'

type Env = Record<string, string | undefined>

/**
 * True only for a local development server: NODE_ENV is exactly `development`, none of the Cloud Run
 * markers is set (an independent second condition) and the platform is not Windows.
 */
export function localRunnerAvailable(env: Env, platform: string): boolean {
  if (env.NODE_ENV !== 'development') return false
  if (platform === 'win32') return false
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
