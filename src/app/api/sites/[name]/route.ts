import { NextRequest, NextResponse } from 'next/server'
import { deleteSite, getSite, readSmallBody, saveSite, sitesGuard } from '../../../../middleware/sitesService.ts'
import { NO_STORE, failure } from '../../../../middleware/routeHelpers.ts'

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ name: string }> }

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const guard = await sitesGuard(request)
    if (guard instanceof NextResponse) return guard
    return NextResponse.json(await getSite(guard.cookie, (await params).name), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'site read')
  }
}

/** Metadata only: `{ version, title }`. */
export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const guard = await sitesGuard(request)
    if (guard instanceof NextResponse) return guard
    const { version, title } = await readSmallBody(request)
    return NextResponse.json(await saveSite(guard.cookie, (await params).name, { version, title }), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'site save')
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const guard = await sitesGuard(request)
    if (guard instanceof NextResponse) return guard
    return NextResponse.json(await deleteSite(guard.cookie, (await params).name), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'site delete')
  }
}
