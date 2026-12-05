'use client'

import { useState } from 'react'
import type { SitesEditorConfig } from '../../data/sitesConfig.ts'
import { checkName, folderName, prepareUpload, suggestName } from '../../lib/siteUpload.ts'
import type { PreparedUpload, UploadChoice } from '../../lib/siteUpload.ts'
import { useUploadSiteMutation } from '../../store/api.ts'
import CharCounter from '../blog/CharCounter.tsx'
import UploadPicker from './UploadPicker.tsx'

interface Props {
  config: SitesEditorConfig
  onCreated: (name: string) => void
  onCancel: () => void
}

// Creates a site as a draft: a name, an optional title and one upload (html, zip or folder).
export default function NewSiteForm({ config, onCreated, onCancel }: Props) {
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [prepared, setPrepared] = useState<PreparedUpload | null>(null)
  const [reading, setReading] = useState(false)
  const [uploadSite, { isLoading: uploading }] = useUploadSiteMutation()
  const nameError = name === '' ? null : checkName(name, config)
  const titleLength = Array.from(title).length
  const ready = prepared !== null && 'upload' in prepared && name !== '' && !nameError && titleLength <= config.maxTitleLength

  const pick = async (choice: UploadChoice, files: File[]) => {
    setReading(true)
    const result = await prepareUpload(choice, files, config)
    setPrepared(result)
    if (name === '') setName(suggestName(choice === 'folder' ? folderName(files) : files[0].name))
    setReading(false)
  }

  const submit = async () => {
    if (!prepared || !('upload' in prepared)) return
    try {
      await uploadSite({ name, title: title.trim() || undefined, upload: prepared.upload }).unwrap()
      onCreated(name)
    } catch {
      // Already reported by the error snackbar.
    }
  }

  return (
    <section className="surface rounded-box flex flex-col gap-4 p-4" aria-label="New site">
      <h2 className="font-semibold">New site</h2>
      <label className="flex flex-col gap-1">
        <span className="text-meta-strong">Name (the address: /sites/name)</span>
        <input
          className="input input-bordered w-full"
          value={name}
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={nameError !== null}
          onChange={(event) => setName(event.target.value.toLowerCase())}
        />
        {nameError && <span className="text-error">{nameError}</span>}
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-meta-strong">Title (optional, defaults to the name)</span>
        <input className="input input-bordered w-full" value={title} onChange={(event) => setTitle(event.target.value)} />
        <CharCounter label="Title length" count={titleLength} max={config.maxTitleLength} />
      </label>
      <UploadPicker disabled={reading || uploading} onPick={(choice, files) => void pick(choice, files)} summary={prepared && 'upload' in prepared ? prepared.summary : undefined} />
      {prepared && 'error' in prepared && <p className="text-error">{prepared.error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button-primary" disabled={!ready || uploading || reading} onClick={() => void submit()}>
          Create draft
        </button>
        <button type="button" className="button-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  )
}
