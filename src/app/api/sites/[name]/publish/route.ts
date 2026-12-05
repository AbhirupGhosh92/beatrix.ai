import { NextRequest, NextResponse } from 'next/server'
import { publishSite, readSmallBody, sitesGuard, unpublishSite } from '../../../../../middleware/sitesService.ts'
import { NO_STORE, failure } from '../../../../../middleware/routeHelpers.ts'

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ name: string }> }

/** Publish the draft: `{ version }`. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const guard = await sitesGuard(request)
    if (guard instanceof NextResponse) return guard
    const { version } = await readSmallBody(request)
    return NextResponse.json(await publishSite(guard.cookie, (await params).name, version), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'site publish')
  }
}

/** Unpublish: `{ version }`. */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const guard = await sitesGuard(request)
    if (guard instanceof NextResponse) return guard
    const { version } = await readSmallBody(request)
    return NextResponse.json(await unpublishSite(guard.cookie, (await params).name, version), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'site unpublish')
  }
}
