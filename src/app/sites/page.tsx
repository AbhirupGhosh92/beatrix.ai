import { Suspense } from 'react'
import SitesPage from '../../components/sites/SitesPage.tsx'
import ResumeNav from '../../components/layout/ResumeNav.tsx'
import { SkeletonPage } from '../../components/ui/Skeleton.tsx'

export default function Sites() {
  return (
    <div className="flex min-h-screen flex-col bg-base-100 text-base-content">
      <ResumeNav title="Sites" />
      <main className="mx-auto w-full max-w-screen-2xl flex-1 px-4 py-6 sm:px-8">
        <Suspense fallback={<SkeletonPage label="Loading your sites" />}>
          <SitesPage />
        </Suspense>
      </main>
    </div>
  )
}
