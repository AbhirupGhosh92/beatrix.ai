import { NextResponse } from 'next/server'
import { getSiteHeaders } from '../../../../middleware/sitesService.ts'

/**
 * Public: the headers of published sites (name, title, publishedAt, authorName only), newest first,
 * cached 30 s on the server. Never an error to the visitor: off, empty or failing all answer an empty list.
 */
export async function GET() {
  return NextResponse.json(await getSiteHeaders(), { headers: { 'Cache-Control': 'public, max-age=30' } })
}
