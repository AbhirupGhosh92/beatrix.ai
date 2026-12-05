import { NextRequest, NextResponse } from 'next/server'
import { listSites, readUploadBody, sitesGuard, uploadSite } from '../../../middleware/sitesService.ts'
import { NO_STORE, failure } from '../../../middleware/routeHelpers.ts'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const guard = await sitesGuard(request)
    if (guard instanceof NextResponse) return guard
    return NextResponse.json(await listSites(guard.cookie, request.nextUrl.searchParams.get('scope')), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'site list')
  }
}

/** Create a site, or replace its draft when `version` is sent: `{ name, title?, version?, upload }`. */
export async function POST(request: NextRequest) {
  try {
    const guard = await sitesGuard(request)
    if (guard instanceof NextResponse) return guard
    // Only these fields are forwarded; an owner, author or storage id sent by the client is never read.
    const { name, title, version, upload } = await readUploadBody(request)
    return NextResponse.json(await uploadSite(guard.cookie, { name, title, version, upload }), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'site upload')
  }
}
