'use client'

import { FilePlus, PenLine, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { SiteSummary } from '../../lib/siteTypes.ts'
import { formatBytes } from '../../lib/siteUpload.ts'
import { useDeleteSiteMutation } from '../../store/api.ts'

interface Props {
  sites: SiteSummary[]
  canSeeAll: boolean
  showAll: boolean
  onToggleAll: (all: boolean) => void
  onOpen: (name: string) => void
  onNew: () => void
}

export function siteBadge(site: SiteSummary): { status: string; label: string } {
  if (site.status !== 'published') return { status: 'draft', label: 'Draft' }
  return site.hasUnpublishedChanges ? { status: 'changes', label: 'Published, newer draft' } : { status: 'published', label: 'Published' }
}

export default function SiteList({ sites, canSeeAll, showAll, onToggleAll, onOpen, onNew }: Props) {
  const [deleteSite, { isLoading: deleting }] = useDeleteSiteMutation()
  const [confirming, setConfirming] = useState<string | null>(null)
  const sorted = [...sites].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  const remove = async (name: string) => {
    try {
      await deleteSite(name).unwrap()
      setConfirming(null)
    } catch {
      // Already reported by the error snackbar.
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="button-primary flex items-center gap-2" onClick={onNew}>
          <FilePlus size={16} aria-hidden="true" /> New site
        </button>
        {canSeeAll && (
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="toggle" checked={showAll} onChange={(event) => onToggleAll(event.target.checked)} />
            <span className="text-meta-strong">Show sites of all authors</span>
          </label>
        )}
      </div>

      {sorted.length === 0 ? (
        <p className="text-muted">No sites yet. Start one with New site.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {sorted.map((site) => {
            const badge = siteBadge(site)
            return (
              <li key={site.name} className="surface rounded-box flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 truncate font-semibold">{site.title || site.name}</p>
                    <span className="site-badge" data-status={badge.status}>
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-meta break-all">
                    /sites/{site.name} · {site.fileCount} {site.fileCount === 1 ? 'file' : 'files'}, {formatBytes(site.fileBytes)}, updated{' '}
                    {site.updatedAt ? new Date(site.updatedAt).toLocaleString() : '-'}
                    {showAll && site.authorEmail && <span> by {site.authorEmail}</span>}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="button-secondary flex items-center gap-2" onClick={() => onOpen(site.name)}>
                    <PenLine size={16} aria-hidden="true" /> Open
                  </button>
                  {confirming === site.name ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-meta-strong">Delete this site?</span>
                      <button type="button" className="button-primary" disabled={deleting} onClick={() => void remove(site.name)}>
                        Delete
                      </button>
                      <button type="button" className="button-secondary" onClick={() => setConfirming(null)}>
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="button-secondary flex items-center gap-2" onClick={() => setConfirming(site.name)}>
                      <Trash2 size={16} aria-hidden="true" /> Delete
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
