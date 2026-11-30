import Link from 'next/link'
import type { ResumeSummary } from '../../lib/resumeTypes.ts'

interface Props {
  applications: ResumeSummary['applications']
}

// The job applications this resume is attached to, as links into the tracker. Nothing is rendered when
// the list is absent (tracker unavailable) or empty.
export default function AttachedApplications({ applications }: Props) {
  if (!applications || applications.length === 0) return null
  return (
    <p className="text-meta flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-semibold">Attached to</span>
      {applications.map((application) => (
        <Link
          key={application.id}
          href={`/job-tracker?open=${encodeURIComponent(application.id)}`}
          className="text-brand underline"
        >
          {application.company} - {application.role}
        </Link>
      ))}
    </p>
  )
}
