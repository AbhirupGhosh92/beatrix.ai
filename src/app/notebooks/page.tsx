import { Suspense } from 'react'
import NotebooksPage from '../../components/notebooks/NotebooksPage.tsx'
import ResumeNav from '../../components/layout/ResumeNav.tsx'
import { SkeletonPage } from '../../components/ui/Skeleton.tsx'

export default function Notebooks() {
  // useSearchParams in NotebooksPage needs a Suspense boundary if the page is ever prerendered.
  return (
    <div className="flex min-h-screen flex-col bg-base-100 text-base-content">
      <ResumeNav title="Notebooks" />
      <main className="mx-auto w-full max-w-screen-2xl flex-1 px-4 py-6 sm:px-8">
        <Suspense fallback={<SkeletonPage label="Loading your notebooks" />}>
          <NotebooksPage />
        </Suspense>
      </main>
    </div>
  )
}
