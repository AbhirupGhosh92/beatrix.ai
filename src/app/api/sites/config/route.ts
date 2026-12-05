import { NextRequest, NextResponse } from 'next/server'
import { can } from '../../../../lib/access.ts'
import type { SitesEditorConfig } from '../../../../data/sitesConfig.ts'
import { getSitesConfig } from '../../../../middleware/sitesConfigService.ts'
import { NO_STORE, failure, sessionCookie, unauthorized } from '../../../../middleware/routeHelpers.ts'
import { verifySession } from '../../../../middleware/sessionService.ts'

/** The limits the authoring page shows and checks early (the function enforces them again). */
export async function GET(request: NextRequest) {
  try {
    const cookie = sessionCookie(request)
    if (!cookie) return unauthorized('Sign-in required.')
    const session = await verifySession(cookie)
    if (!session) return unauthorized('Sign-in required.')
    const config = await getSitesConfig()
    if (!config.enabled) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE })
    if (!can(session.role, 'sites:write')) {
      return NextResponse.json({ error: 'Not allowed.' }, { status: 403, headers: NO_STORE })
    }
    const body: SitesEditorConfig = {
      maxSitesPerAuthor: config.maxSitesPerAuthor,
      maxUploadBytes: config.maxUploadBytes,
      maxTotalBytes: config.maxTotalBytes,
      maxFileBytes: config.maxFileBytes,
      maxFiles: config.maxFiles,
      maxPathLength: config.maxPathLength,
      maxNameLength: config.maxNameLength,
      maxTitleLength: config.maxTitleLength,
      previewMinutes: config.previewMinutes,
      isAdmin: session.role === 'admin',
    }
    return NextResponse.json(body, { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'sites config')
  }
}
