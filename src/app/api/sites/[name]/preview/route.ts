import { NextRequest, NextResponse } from 'next/server'
import { mintPreviewToken, sitesGuard } from '../../../../../middleware/sitesService.ts'
import { NO_STORE, failure } from '../../../../../middleware/routeHelpers.ts'

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ name: string }> }

/** Mints a short-lived draft preview token: `{ token, expiresAt }`. A new token replaces the old one. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const guard = await sitesGuard(request)
    if (guard instanceof NextResponse) return guard
    return NextResponse.json(await mintPreviewToken(guard.cookie, (await params).name), { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'site preview')
  }
}
