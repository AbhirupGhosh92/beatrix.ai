import Link from 'next/link'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getProfile } from '../../../middleware/profileService.ts'
import { getSiteHeaders } from '../../../middleware/sitesService.ts'
import { getSitesConfig } from '../../../middleware/sitesConfigService.ts'

// Public list of published sites, server rendered. 404 while the feature is off.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Hosted pages' }

export default async function SitesAllPage() {
  if (!(await getSitesConfig()).enabled) notFound()
  const [headers, profile] = await Promise.all([
    getSiteHeaders().catch((err) => {
      console.error('site headers failed:', err)
      return []
    }),
    getProfile(),
  ])
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 edge-b bg-base-100/80 backdrop-blur">
        <div className="mx-auto flex w-full max-w-screen-2xl items-center px-3 py-3 sm:px-6 lg:px-8">
          <Link href="/" className="text-lg font-semibold hover-subtle">
            {profile.person.name}
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-screen-2xl flex-1 px-3 py-10 sm:px-6 lg:px-8">
        <h1 className="heading-display mb-8 text-2xl sm:text-3xl">Hosted pages</h1>
        {headers.length === 0 ? (
          <p className="text-muted">No pages have been published yet.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {headers.map((item) => (
              <li key={item.name} className="h-full">
                <article className="blog-card flex h-full flex-col gap-3">
                  <p className="text-meta">
                    {item.authorName} · <time dateTime={item.publishedAt}>{new Date(item.publishedAt).toLocaleDateString('en-US')}</time>
                  </p>
                  <h2 className="break-words text-lg font-semibold">
                    <Link href={`/sites/${item.name}`} className="blog-card-link">
                      {item.title}
                    </Link>
                  </h2>
                </article>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}
