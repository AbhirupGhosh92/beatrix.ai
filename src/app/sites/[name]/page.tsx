import { cache } from 'react'
import Link from 'next/link'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { HOSTED_SANDBOX } from '../../../lib/siteHeaders.ts'
import { getPublicSite } from '../../../middleware/sitesService.ts'
import { getSitesConfig } from '../../../middleware/sitesConfigService.ts'

// The trusted wrapper around a published site: a slim label and one sandboxed frame for the hosted files.
// 404 while the feature is off and for an unpublished or unknown name.
export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ name: string }> }

const load = cache(async (name: string) => {
  if (!(await getSitesConfig()).enabled) return null
  try {
    return await getPublicSite(name)
  } catch (err) {
    console.error('public site failed:', err)
    return null
  }
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const site = await load((await params).name)
  return site ? { title: site.title } : {}
}

export default async function SiteWrapperPage({ params }: Props) {
  const { name } = await params
  const site = await load(name)
  if (!site) notFound()
  const file = `/sites/${site.name}/f/index.html`
  return (
    <div className="flex h-dvh min-h-screen flex-col">
      <header className="edge-b flex flex-wrap items-center gap-x-4 gap-y-1 bg-base-100 px-3 py-2 sm:px-6">
        <h1 className="min-w-0 truncate font-semibold">{site.title}</h1>
        <p className="text-meta min-w-0">Hosted page by {site.authorName}, not part of this site</p>
        <Link href="/sites/all" className="text-meta hover-subtle ml-auto">
          All hosted pages
        </Link>
      </header>
      <iframe className="site-frame" title={site.title} src={file} sandbox={HOSTED_SANDBOX} referrerPolicy="no-referrer" />
      <noscript>
        <p className="p-3">
          <a href={file}>Open {site.title}</a>
        </p>
      </noscript>
    </div>
  )
}
