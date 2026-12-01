import { cache } from 'react'
import Link from 'next/link'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import ReaderFrame from '../../../components/blog/ReaderFrame.tsx'
import NotebookContent from '../../../components/notebooks/NotebookContent.tsx'
import { getNotebookConfig } from '../../../middleware/notebookConfigService.ts'
import { getPublicNotebook } from '../../../middleware/notebookService.ts'
import { getProfile } from '../../../middleware/profileService.ts'

// A published notebook, server rendered for everyone (the proxy lets only /notebook/<id> through
// without a session). 404 while the feature is off and for a draft, deleted or unknown notebook.
// Cells and saved outputs only: no run control and no kernel code.
export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ id: string }> }

const load = cache(async (id: string) => {
  if (!(await getNotebookConfig()).enabled) return null
  try {
    return await getPublicNotebook(id)
  } catch (err) {
    console.error('public notebook failed:', err)
    return null
  }
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const notebook = await load((await params).id)
  return notebook ? { title: notebook.title, description: notebook.description } : {}
}

export default async function NotebookPage({ params }: Props) {
  const { id } = await params
  const [notebook, profile] = await Promise.all([load(id), getProfile()])
  if (!notebook) notFound()
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 edge-b bg-base-100/80 backdrop-blur">
        <div className="mx-auto flex w-full max-w-screen-2xl items-center gap-4 px-3 py-3 sm:px-6 lg:px-8">
          <Link href="/" className="text-lg font-semibold hover-subtle">
            {profile.person.name}
          </Link>
          <Link href="/notebook" className="text-meta hover-subtle ml-auto">
            All notebooks
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-screen-2xl flex-1 px-3 py-10 sm:px-6 lg:px-8">
        <ReaderFrame>
          <article className="reader-article flex flex-col gap-6">
            <header className="flex flex-col gap-3">
              <h1 className="reader-title">{notebook.title}</h1>
              <p className="reader-byline text-meta">
                <span>{notebook.authorName}</span>
                <span aria-hidden="true">·</span>
                <time dateTime={notebook.publishedAt}>{new Date(notebook.publishedAt).toLocaleDateString('en-US')}</time>
              </p>
            </header>
            <NotebookContent notebook={notebook.notebook} />
          </article>
        </ReaderFrame>
      </main>
    </div>
  )
}
