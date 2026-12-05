// Static sites (issue #161, D8): turns what the author picked in the browser into the upload payload of
// POST /api/sites, with early checks against the editor limits. The checks only save a round trip; the
// function re-validates everything and its message is the one shown when it refuses.
import type { SitesEditorConfig } from '../data/sitesConfig.ts'
import { checkSiteFiles, parseSiteName } from './siteFiles.ts'
import type { UploadPayload } from './siteTypes.ts'

export type UploadChoice = 'file' | 'folder'

export type PreparedUpload = { upload: UploadPayload; summary: string } | { error: string }

export type UploadLimitsInput = Pick<
  SitesEditorConfig,
  'maxUploadBytes' | 'maxTotalBytes' | 'maxFileBytes' | 'maxFiles' | 'maxPathLength' | 'maxNameLength' | 'maxTitleLength'
>

const HTML_FILE = /\.html?$/i
const ZIP_FILE = /\.zip$/i

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Base64 of a file's bytes, read by the browser itself (no per-byte string building, any size). */
export function toBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result)
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/** A site name suggested from a file or folder name: lowercase letters, digits and single hyphens. */
export function suggestName(raw: string): string {
  return raw
    .replace(/\.[A-Za-z0-9]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** The name of the folder a folder pick came from (first segment of webkitRelativePath). */
export function folderName(files: readonly File[]): string {
  const first = files[0]?.webkitRelativePath ?? ''
  return first.includes('/') ? first.split('/')[0] : ''
}

/** Early name check with the function's own rules (the same pure parser). */
export function checkName(name: string, limits: Pick<UploadLimitsInput, 'maxNameLength'>): string | null {
  const parsed = parseSiteName(name, limits)
  return 'error' in parsed ? parsed.error : null
}

/** Reads one html or zip file, or a folder pick, into the payload; sizes are pre-checked against the limits. */
export async function prepareUpload(choice: UploadChoice, files: readonly File[], limits: UploadLimitsInput): Promise<PreparedUpload> {
  if (files.length === 0) return { error: 'Choose a file or a folder first.' }
  if (choice === 'file') {
    const file = files[0]
    const isHtml = HTML_FILE.test(file.name)
    if (!isHtml && !ZIP_FILE.test(file.name)) return { error: 'Choose an .html, .htm or .zip file.' }
    if (file.size > limits.maxUploadBytes) {
      return { error: `${file.name} is ${formatBytes(file.size)}; the upload limit is ${formatBytes(limits.maxUploadBytes)}.` }
    }
    const dataBase64 = await toBase64(file)
    return {
      upload: isHtml ? { kind: 'html', name: file.name, dataBase64 } : { kind: 'zip', dataBase64 },
      summary: `${file.name} (${formatBytes(file.size)})`,
    }
  }
  const entries = files.map((file) => ({ path: file.webkitRelativePath || file.name, size: file.size, file }))
  const checked = checkSiteFiles(entries, limits)
  if ('error' in checked) return { error: checked.error }
  const total = entries.reduce((sum, entry) => sum + entry.size, 0)
  if (total > limits.maxUploadBytes) {
    return { error: `The folder is ${formatBytes(total)}; the upload limit is ${formatBytes(limits.maxUploadBytes)}.` }
  }
  // The raw paths are sent; the function strips the top folder and checks them again.
  const payload = await Promise.all(entries.map(async (entry) => ({ path: entry.path, dataBase64: await toBase64(entry.file) })))
  return { upload: { kind: 'files', files: payload }, summary: `${checked.files.length} files (${formatBytes(total)})` }
}
