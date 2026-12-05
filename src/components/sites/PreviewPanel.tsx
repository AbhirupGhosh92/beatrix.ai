'use client'

import { ExternalLink, Eye } from 'lucide-react'
import { useState } from 'react'
import { HOSTED_SANDBOX } from '../../lib/siteHeaders.ts'
import { usePreviewSiteMutation } from '../../store/api.ts'

interface Props {
  name: string
  /** Bumped by the parent after the files change, which closes a preview of the old files. */
  filesKey: number
  previewMinutes: number
}

// Draft preview: mints a short-lived link and shows the draft in a sandboxed frame (the same flags as the
// public page). The link is a bearer URL, so it is only ever rendered here for the author or admin.
export default function PreviewPanel({ name, filesKey, previewMinutes }: Props) {
  const [mint, { isLoading }] = usePreviewSiteMutation()
  const [shown, setShown] = useState<{ token: string; expiresAt: string; key: number } | null>(null)
  const current = shown && shown.key === filesKey ? shown : null

  const open = async () => {
    try {
      const result = await mint(name).unwrap()
      setShown({ ...result, key: filesKey })
    } catch {
      // Already reported by the error snackbar.
    }
  }
  const src = current ? `/site-preview/${current.token}/index.html` : ''

  return (
    <section className="surface rounded-box flex flex-col gap-3 p-4" aria-label="Preview">
      <p className="text-meta-strong font-semibold">Preview of the draft</p>
      <p className="text-meta">The preview link works for {previewMinutes} minutes and shows the draft, not the published version. Anyone holding the link can see the draft until it expires.</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button-secondary flex items-center gap-2" disabled={isLoading} onClick={() => void open()}>
          <Eye size={16} aria-hidden="true" /> {current ? 'New preview link' : 'Preview'}
        </button>
        {current && (
          <a href={src} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 underline">
            Open in new tab <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
      </div>
      {current && (
        <>
          <p className="text-meta">Link valid until {new Date(current.expiresAt).toLocaleTimeString()}.</p>
          <iframe className="site-preview-frame" title={`Preview of ${name}`} src={src} sandbox={HOSTED_SANDBOX} referrerPolicy="no-referrer" />
        </>
      )}
    </section>
  )
}
