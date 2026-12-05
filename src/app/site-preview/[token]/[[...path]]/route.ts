import { hostedFileResponse } from '../../../../middleware/sitesService.ts'

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ token: string; path?: string[] }> }

/** A draft file behind a short-lived preview token. Same hosted header set, `no-store`, no cookie. */
export async function GET(_request: Request, { params }: Context) {
  const { token, path } = await params
  return hostedFileResponse({ kind: 'preview', token, path })
}
