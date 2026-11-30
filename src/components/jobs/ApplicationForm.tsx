'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ExternalLink, FileText, Loader2, Save, Trash2, X } from 'lucide-react'
import type { TrackerStatus } from '../../data/resumeConfig.ts'
import type { ApplicationSummary, TrackerLimits } from '../../lib/applicationTypes.ts'
import {
  useCreateApplicationMutation,
  useDeleteApplicationMutation,
  useListResumesQuery,
  useUpdateApplicationMutation,
} from '../../store/api.ts'
import LabelInput from './LabelInput.tsx'

interface Props {
  /** The application being edited, or null for a new one. */
  application: ApplicationSummary | null
  statuses: TrackerStatus[]
  limits: TrackerLimits
  suggestions: string[]
  onDeleted: () => void
  onClose: () => void
}

interface Draft {
  company: string
  role: string
  jobUrl: string
  status: string
  appliedAt: string
  notes: string
  labels: string[]
  /** Id of the attached resume, or '' for none. */
  resumeId: string
}

const today = () => new Date().toISOString().slice(0, 10)

function fromApplication(a: ApplicationSummary | null, statuses: TrackerStatus[]): Draft {
  return {
    company: a?.company ?? '',
    role: a?.role ?? '',
    jobUrl: a?.jobUrl ?? '',
    status: a?.status ?? statuses[0]?.id ?? '',
    appliedAt: a?.appliedAt ?? today(),
    notes: a?.notes ?? '',
    labels: a?.labels ?? [],
    resumeId: a?.resumeId ?? '',
  }
}

export default function ApplicationForm({ application, statuses, limits, suggestions, onDeleted, onClose }: Props) {
  const [createApplication] = useCreateApplicationMutation()
  const [updateApplication] = useUpdateApplicationMutation()
  const [deleteApplication] = useDeleteApplicationMutation()
  const resumesQuery = useListResumesQuery()
  const [draft, setDraft] = useState<Draft>(() => fromApplication(application, statuses))
  const [saved, setSaved] = useState<Draft>(draft)
  const [current, setCurrent] = useState<ApplicationSummary | null>(application)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const resumes = resumesQuery.data?.resumes ?? []
  // A resume that is no longer listed (deleted meanwhile) still shows as the current value.
  const attached = resumes.find((r) => r.id === draft.resumeId)

  // API failures raise their own error snackbar (store), so this only guards against double sends.
  async function run(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
    } catch {
      // Already reported by the snackbar.
    } finally {
      setBusy(false)
    }
  }

  const save = () =>
    run(async () => {
      const { company, role, jobUrl, status, appliedAt, notes, labels, resumeId } = draft
      const input = { company, role, jobUrl, status, appliedAt, notes, labels, resumeId: resumeId || null }
      const { application: next } = current
        ? await updateApplication({ id: current.id, input }).unwrap()
        : await createApplication(input).unwrap()
      const after = { ...draft, labels: next.labels, resumeId: next.resumeId ?? '' }
      setCurrent(next)
      setSaved(after)
      setDraft(after)
    })

  const remove = () =>
    run(async () => {
      if (!current) return
      await deleteApplication(current.id).unwrap()
      onDeleted()
    })

  return (
    <form
      className="surface rounded-box flex flex-col gap-4 p-4 sm:p-6"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="heading-display text-lg font-bold text-brand">{current ? 'Edit application' : 'New application'}</h2>
        <button type="button" className="button-accent btn-square" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-meta-strong font-semibold">Company</span>
          <input className="input input-bordered w-full" required maxLength={100} value={draft.company} onChange={(e) => set('company', e.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-meta-strong font-semibold">Role</span>
          <input className="input input-bordered w-full" required maxLength={100} value={draft.role} onChange={(e) => set('role', e.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-meta-strong font-semibold">Status</span>
          <select className="select select-bordered w-full" value={draft.status} onChange={(e) => set('status', e.target.value)}>
            {statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-meta-strong font-semibold">Applied date</span>
          <input type="date" className="input input-bordered w-full" required value={draft.appliedAt} onChange={(e) => set('appliedAt', e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-meta-strong font-semibold">Job posting link</span>
          <span className="flex items-center gap-2">
            <input
              type="url"
              className="input input-bordered w-full"
              maxLength={2000}
              placeholder="https://..."
              value={draft.jobUrl}
              onChange={(e) => set('jobUrl', e.target.value)}
            />
            {saved.jobUrl && saved.jobUrl === draft.jobUrl && (
              <a className="button-secondary shrink-0" href={saved.jobUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={16} /> Open
              </a>
            )}
          </span>
        </label>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-meta-strong font-semibold">Labels</span>
          <LabelInput labels={draft.labels} suggestions={suggestions} max={limits.maxLabels} maxLength={limits.maxLabelLength} onChange={(labels) => set('labels', labels)} />
        </div>
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-meta-strong font-semibold">Notes</span>
          <textarea className="textarea textarea-bordered min-h-24 w-full" maxLength={limits.maxNotesLength} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
        </label>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <label className="text-meta-strong font-semibold" htmlFor="application-resume">Resume</label>
          {resumesQuery.isError ? (
            <span className="text-meta">Resumes are unavailable.</span>
          ) : resumesQuery.isLoading ? (
            <span className="text-meta">Loading your resumes...</span>
          ) : resumes.length === 0 && !draft.resumeId ? (
            <span className="text-meta">
              You have no resumes yet. <Link className="text-brand" href="/resume-builder">Create one in the resume builder</Link>.
            </span>
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              <select id="application-resume" className="select select-bordered min-w-0 flex-1" value={draft.resumeId} onChange={(e) => set('resumeId', e.target.value)}>
                <option value="">None</option>
                {resumes.map((r) => <option key={r.id} value={r.id}>{r.title || 'Untitled'}</option>)}
                {draft.resumeId && !attached && <option value={draft.resumeId}>Resume no longer available</option>}
              </select>
              {attached && saved.resumeId === draft.resumeId && (
                <Link className="button-secondary shrink-0" href={`/resume-builder?open=${attached.id}`}>
                  <FileText size={16} /> Open {attached.title || 'Untitled'}
                </Link>
              )}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="button-primary" disabled={busy || (current !== null && !dirty) || draft.company.trim() === '' || draft.role.trim() === ''}>
          {busy ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />} Save
        </button>
        {current && (
          <span className="ml-auto flex items-center gap-2">
            {confirming ? (
              <>
                <button type="button" className="button-secondary" disabled={busy} onClick={() => void remove()}>Confirm delete</button>
                <button type="button" className="button-accent" onClick={() => setConfirming(false)}>Cancel</button>
              </>
            ) : (
              <button type="button" className="button-secondary" onClick={() => setConfirming(true)} aria-label="Delete application">
                <Trash2 size={16} />
              </button>
            )}
          </span>
        )}
      </div>
    </form>
  )
}
