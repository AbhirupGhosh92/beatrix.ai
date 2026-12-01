import Link from 'next/link'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getNotebookConfig } from '../../middleware/notebookConfigService.ts'
import { getNotebookHeaders } from '../../middleware/notebookService.ts'
import { getProfile } from '../../middleware/profileService.ts'

// Public list of published notebooks, server rendered. 404 while the feature is off.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Notebooks' }

export default async function NotebookListPage() {
  if (!(await getNotebookConfig()).enabled) notFound()
  const [headers, profile] = await Promise.all([
    getNotebookHeaders().catch((err) => {
      console.error('notebook headers failed:', err)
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
        <h1 className="heading-display mb-8 text-2xl sm:text-3xl">Notebooks</h1>
        {headers.length === 0 ? (
          <p className="text-muted">No notebooks have been published yet.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {headers.map((item) => (
              <li key={item.id} className="h-full">
                <article className="blog-card flex h-full flex-col gap-3">
                  <p className="text-meta">
                    {item.authorName} · <time dateTime={item.publishedAt}>{new Date(item.publishedAt).toLocaleDateString('en-US')}</time>
                  </p>
                  <h2 className="break-words text-lg font-semibold">
                    <Link href={`/notebook/${item.id}`} className="blog-card-link">
                      {item.title}
                    </Link>
                  </h2>
                  <p className="text-muted break-words">{item.description}</p>
                </article>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}
