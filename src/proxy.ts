// The route gate. Default-deny: every path not listed as public in src/lib/access.ts needs a valid
// session, and some need more than that (e.g. /admin needs cms:write). The Cloud Functions and API
// routes check permissions again next to the data; this is the first line, not the only one.
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import {
  can,
  featureItemId,
  isBlogRoute,
  isFeatureEnabled,
  isNotebookRoute,
  isNullOriginApiRequest,
  isSitesRoute,
  requiredPermission,
} from './lib/access.ts'
import { getBlogConfig } from './middleware/blogConfigService.ts'
import { getNotebookConfig } from './middleware/notebookConfigService.ts'
import { getSitesConfig } from './middleware/sitesConfigService.ts'
import { getProfile } from './middleware/profileService.ts'
import { SESSION_COOKIE, verifySession } from './middleware/sessionService.ts'
import type { Session } from './middleware/sessionService.ts'

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' }

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const needed = requiredPermission(pathname)
  if (!needed) return NextResponse.next()

  const isApi = pathname === '/api' || pathname.startsWith('/api/')
  // A sandboxed hosted page sends `Origin: null`; it never gets to the session check (defense in
  // depth for the hosted-site isolation, the session cookie is also SameSite=Lax).
  if (isNullOriginApiRequest(pathname, request.headers.get('origin'))) {
    return NextResponse.json({ error: 'Not allowed.' }, { status: 403, headers: NO_STORE })
  }
  const home = () => {
    const url = request.nextUrl.clone()
    url.pathname = '/'
    url.search = ''
    return NextResponse.redirect(url)
  }

  const cookie = request.cookies.get(SESSION_COOKIE)?.value
  let session: Session | null
  try {
    session = await verifySession(cookie)
  } catch (err) {
    // The session check is unreachable: fail closed, and keep the cookie for when it recovers.
    console.error('session check failed:', err)
    return isApi ? NextResponse.json({ error: 'Request failed.' }, { status: 503, headers: NO_STORE }) : home()
  }

  if (!session) {
    const response = isApi
      ? NextResponse.json({ error: 'Sign-in required.' }, { status: 401, headers: NO_STORE })
      : home()
    if (cookie) response.cookies.delete(SESSION_COOKIE)
    return response
  }

  // blog:write comes from blog-config.json (admin always); getBlogConfig() never throws and falls
  // back to the example (admin only, enabled), so an unreadable config means admin only.
  const blogConfig = isBlogRoute(pathname) ? await getBlogConfig() : null
  if (!can(session.role, needed, { blogWriteRoles: blogConfig?.writeRoles })) {
    return isApi ? NextResponse.json({ error: 'Not allowed.' }, { status: 403, headers: NO_STORE }) : home()
  }

  // The blog is switched by its own config, not by a menu item: 404 for every role while it is off.
  if (blogConfig && !blogConfig.enabled) {
    return isApi
      ? NextResponse.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE })
      : NextResponse.rewrite(new URL('/_not-found', request.url), { status: 404 })
  }

  // The notebooks feature is switched by notebook-config.json: 404 for every role while it is off.
  // getNotebookConfig() never throws and falls back to the example (enabled).
  if (isNotebookRoute(pathname) && !(await getNotebookConfig()).enabled) {
    return isApi
      ? NextResponse.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE })
      : NextResponse.rewrite(new URL('/_not-found', request.url), { status: 404 })
  }

  // The static sites feature is switched by sites-config.json: 404 for every role while it is off.
  // getSitesConfig() never throws and falls back to the example (enabled). The public hosted routes
  // check `enabled` themselves because the proxy lets them through.
  if (isSitesRoute(pathname) && !(await getSitesConfig()).enabled) {
    return isApi
      ? NextResponse.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE })
      : NextResponse.rewrite(new URL('/_not-found', request.url), { status: 404 })
  }

  // A switchable feature exists only while its menu item is enabled; getProfile() never throws and
  // falls back to the example (item off), so an unreadable config keeps the route closed.
  const itemId = featureItemId(pathname)
  if (itemId) {
    const { nav } = await getProfile()
    if (!isFeatureEnabled(nav.drawerItems, itemId)) {
      return isApi
        ? NextResponse.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE })
        : NextResponse.rewrite(new URL('/_not-found', request.url), { status: 404 })
    }
  }
  return NextResponse.next()
}

// Every path except exactly /about, which is public and cached by the CDN (see next.config.ts);
// App Hosting does not cache routes the proxy runs on. Exclude only public paths here.
export const config = { matcher: ['/((?!about$).*)'] }
