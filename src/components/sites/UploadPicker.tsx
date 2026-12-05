'use client'

import { FileUp, FolderUp } from 'lucide-react'
import { useRef } from 'react'

interface Props {
  /** Called with the chosen files and which input they came from. */
  onPick: (choice: 'file' | 'folder', files: File[]) => void
  disabled?: boolean
  /** What the author picked, shown under the buttons. */
  summary?: string
}

// Two native inputs behind two buttons: one html or zip file, or a whole folder (webkitdirectory).
export default function UploadPicker({ onPick, disabled, summary }: Props) {
  const fileRef = useRef<HTMLInputElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const folderAttrs = { webkitdirectory: '' } as Record<string, string>

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button-secondary flex items-center gap-2" disabled={disabled} onClick={() => fileRef.current?.click()}>
          <FileUp size={16} aria-hidden="true" /> HTML file or zip
        </button>
        <button type="button" className="button-secondary flex items-center gap-2" disabled={disabled} onClick={() => folderRef.current?.click()}>
          <FolderUp size={16} aria-hidden="true" /> Folder
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".html,.htm,.zip"
        className="hidden"
        aria-label="Choose an HTML file or a zip archive"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length > 0) onPick('file', files)
        }}
      />
      <input
        ref={folderRef}
        type="file"
        multiple
        className="hidden"
        aria-label="Choose a folder"
        {...folderAttrs}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length > 0) onPick('folder', files)
        }}
      />
      {summary && <p className="text-meta break-words">Selected: {summary}</p>}
    </div>
  )
}
