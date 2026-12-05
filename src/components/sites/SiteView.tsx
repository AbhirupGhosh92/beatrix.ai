'use client'

import { ArrowLeft, Copy, ExternalLink, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { SitesEditorConfig } from '../../data/sitesConfig.ts'
import { formatBytes, prepareUpload } from '../../lib/siteUpload.ts'
import type { PreparedUpload, UploadChoice } from '../../lib/siteUpload.ts'
import { useAppDispatch } from '../../store/hooks.ts'
import {
  useDeleteSiteMutation,
  useGetSiteQuery,
  usePublishSiteMutation,
  useSaveSiteMutation,
  useUnpublishSiteMutation,
  useUploadSiteMutation,
} from '../../store/api.ts'
import { notify } from '../../store/notifications.ts'
import CharCounter from '../blog/CharCounter.tsx'
import { ErrorState, SkeletonRows } from '../ui/Skeleton.tsx'
import PreviewPanel from './PreviewPanel.tsx'
import { siteBadge } from './SiteList.tsx'
import UploadPicker from './UploadPicker.tsx'

interface Props {
  name: string
  config: SitesEditorConfig
  onClose: () => void
}

// One site: its files, title, replace, preview, publish and the public link. Every write quotes the
// version it read, so a stale page gets a conflict from the function instead of overwriting.
export default function SiteView({ name, config, onClose }: Props) {
  const query = useGetSiteQuery(name)
  const dispatch = useAppDispatch()
  const [uploadSite, { isLoading: uploading }] = useUploadSiteMutation()
  const [saveSite, { isLoading: saving }] = useSaveSiteMutation()
  const [publish, { isLoading: publishing }] = usePublishSiteMutation()
  const [unpublish, { isLoading: unpublishing }] = useUnpublishSiteMutation()
  const [deleteSite, { isLoading: deleting }] = useDeleteSiteMutation()
  const [title, setTitle] = useState<string | null>(null)
  const [prepared, setPrepared] = useState<PreparedUpload | null>(null)
  const [reading, setReading] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const site = query.data?.site
  if (query.isLoading) return <SkeletonRows rows={4} />
  if (!site) {
    const message = (query.error && 'message' in query.error ? query.error.message : undefined) ?? 'This site could not be loaded.'
    return <ErrorState message={message} onRetry={() => void query.refetch()} />
  }

  const badge = siteBadge(site)
  const shownTitle = title ?? site.title
  const titleLength = Array.from(shownTitle).length
  const titleInvalid = shownTitle.trim() === '' || titleLength > config.maxTitleLength
  const busy = uploading || saving || publishing || unpublishing || deleting || reading
  const published = site.status === 'published'

  const pick = async (choice: UploadChoice, files: File[]) => {
    setReading(true)
    setPrepared(await prepareUpload(choice, files, config))
    setReading(false)
  }
  const replace = async () => {
    if (!prepared || !('upload' in prepared)) return
    try {
      await uploadSite({ name, version: site.version, upload: prepared.upload }).unwrap()
      setPrepared(null)
    } catch {
      // Already reported by the error snackbar.
    }
  }
  const saveTitle = async () => {
    try {
      await saveSite({ name, version: site.version, title: shownTitle.trim() }).unwrap()
      setTitle(null)
    } catch {
      // Already reported by the error snackbar.
    }
  }
  const change = async (action: typeof publish | typeof unpublish) => {
    try {
      await action({ name, version: site.version }).unwrap()
    } catch {
      // Already reported by the error snackbar.
    }
  }
  const remove = async () => {
    try {
      await deleteSite(name).unwrap()
      onClose()
    } catch {
      // Already reported by the error snackbar.
    }
  }
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/sites/${name}`)
      dispatch(notify('success', 'Link copied.'))
    } catch {
      dispatch(notify('error', 'Could not copy the link.'))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="button-secondary flex items-center gap-2" onClick={onClose}>
          <ArrowLeft size={16} aria-hidden="true" /> All sites
        </button>
        <span className="site-badge" data-status={badge.status}>
          {badge.label}
        </span>
      </div>

      <section className="surface rounded-box flex flex-col gap-3 p-4" aria-label="Details">
        <h2 className="break-all font-semibold">/sites/{site.name}</h2>
        <label className="flex flex-col gap-1">
          <span className="text-meta-strong">Title</span>
          <input className="input input-bordered w-full" value={shownTitle} onChange={(event) => setTitle(event.target.value)} />
          <CharCounter label="Title length" count={titleLength} max={config.maxTitleLength} />
        </label>
        <div>
          <button type="button" className="button-secondary" disabled={busy || title === null || titleInvalid} onClick={() => void saveTitle()}>
            Save title
          </button>
        </div>
      </section>

      <section className="surface rounded-box flex flex-col gap-3 p-4" aria-label="Files">
        <p className="text-meta-strong font-semibold">
          Draft files ({site.files.length}, {formatBytes(site.fileBytes)})
        </p>
        <ul className="text-meta max-h-56 overflow-auto">
          {site.files.map((file) => (
            <li key={file.path} className="flex justify-between gap-3">
              <span className="min-w-0 break-all">{file.path}</span>
              <span className="shrink-0">{formatBytes(file.size)}</span>
            </li>
          ))}
        </ul>
        <p className="text-meta-strong font-semibold">Replace files</p>
        <p className="text-meta">
          Limits: {formatBytes(config.maxUploadBytes)} per upload, {formatBytes(config.maxTotalBytes)} unpacked, {formatBytes(config.maxFileBytes)} per file, {config.maxFiles} files.
          Replacing changes the draft only; the public page stays as published until you publish again.
        </p>
        <UploadPicker disabled={busy} onPick={(choice, files) => void pick(choice, files)} summary={prepared && 'upload' in prepared ? prepared.summary : undefined} />
        {prepared && 'error' in prepared && <p className="text-error">{prepared.error}</p>}
        <div>
          <button type="button" className="button-primary" disabled={busy || !prepared || !('upload' in prepared)} onClick={() => void replace()}>
            Replace draft files
          </button>
        </div>
      </section>

      <PreviewPanel name={name} filesKey={site.version} previewMinutes={config.previewMinutes} />

      <section className="surface rounded-box flex flex-col gap-3 p-4" aria-label="Publish">
        <p className="text-meta-strong font-semibold">Publish</p>
        <p className="text-meta">
          Publishing makes a copy of the draft public at the link below. The page runs in a sandbox and is labelled as hosted content that is not part of this site.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="button-primary" disabled={busy} onClick={() => void change(publish)}>
            {published ? 'Publish again' : 'Publish'}
          </button>
          {published && (
            <button type="button" className="button-secondary" disabled={busy} onClick={() => void change(unpublish)}>
              Unpublish
            </button>
          )}
        </div>
        {published && (
          <div className="flex flex-wrap items-center gap-3">
            <a href={`/sites/${site.name}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 break-all underline">
              /sites/{site.name} <ExternalLink size={14} aria-hidden="true" />
            </a>
            <button type="button" className="button-secondary flex items-center gap-2" onClick={() => void copyLink()}>
              <Copy size={16} aria-hidden="true" /> Copy link
            </button>
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        {confirming ? (
          <>
            <span className="text-meta-strong">Delete this site and its files?</span>
            <button type="button" className="button-primary" disabled={busy} onClick={() => void remove()}>
              Delete
            </button>
            <button type="button" className="button-secondary" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="button-secondary flex items-center gap-2" onClick={() => setConfirming(true)}>
            <Trash2 size={16} aria-hidden="true" /> Delete site
          </button>
        )}
      </div>
    </div>
  )
}
