import { hostedFileResponse } from '../../../../../middleware/sitesService.ts'

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ name: string; path?: string[] }> }

/** A published file of a hosted site. Every response carries the hosted header set; no cookie is read or set. */
export async function GET(_request: Request, { params }: Context) {
  const { name, path } = await params
  return hostedFileResponse({ kind: 'published', name, path })
}
