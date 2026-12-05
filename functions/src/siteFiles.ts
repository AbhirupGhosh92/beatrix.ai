// Static sites (OpenSpec change static-sites, issue #161): names, paths, content types and the whole-set
// checks of an uploaded site. Everything here is pure and import-free; the same file is mirrored byte
// for byte in functions/src/siteFiles.ts (`diff` must be empty), because the function never trusts the
// browser's pre-check.

export interface UploadLimits {
  maxUploadBytes: number
  maxTotalBytes: number
  maxFileBytes: number
  maxFiles: number
  maxPathLength: number
  maxNameLength: number
  maxTitleLength: number
}

export const SITE_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
export const MIN_NAME_LENGTH = 3
export const MAX_PATH_DEPTH = 8
export const ENTRY_PAGE = 'index.html'

/** Names that are routes of this site or would be confusing; a name starting with `_` is refused too. */
export const RESERVED_NAMES: readonly string[] = [
  'all',
  'new',
  'config',
  'api',
  'admin',
  'preview',
  'f',
  'index',
  'www',
  'static',
  'assets',
  '_next',
]

const TEXT = '; charset=utf-8'
/** The only extensions that are stored and served; the content type comes from here, never from the client. */
export const SITE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  html: 'text/html' + TEXT,
  htm: 'text/html' + TEXT,
  css: 'text/css' + TEXT,
  js: 'text/javascript' + TEXT,
  mjs: 'text/javascript' + TEXT,
  json: 'application/json' + TEXT,
  txt: 'text/plain' + TEXT,
  xml: 'application/xml' + TEXT,
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  map: 'application/json' + TEXT,
  webmanifest: 'application/manifest+json' + TEXT,
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  wasm: 'application/wasm',
  pdf: 'application/pdf',
}

/** A short, safe excerpt of untrusted input for a message: control characters become `?`, long text is cut. */
export function excerpt(value: unknown, max = 40): string {
  const text = typeof value === 'string' ? value : String(value)
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    out += code < 32 || code === 127 || (code >= 0x80 && code < 0xa0) ? '?' : ch
    if (out.length >= max) return `"${out}..."`
  }
  return `"${out}"`
}

export function parseSiteName(value: unknown, limits: Pick<UploadLimits, 'maxNameLength'>): { name: string } | { error: string } {
  if (typeof value !== 'string' || value === '') return { error: 'The site name is required.' }
  if (value.length < MIN_NAME_LENGTH || value.length > limits.maxNameLength) {
    return { error: `The site name must be ${MIN_NAME_LENGTH} to ${limits.maxNameLength} characters (maxNameLength).` }
  }
  if (!SITE_NAME.test(value) || value.includes('--')) {
    return {
      error: `The site name ${excerpt(value)} may only use lowercase letters, digits and single hyphens, and must start and end with a letter or digit.`,
    }
  }
  if (RESERVED_NAMES.includes(value) || value.startsWith('_')) {
    return { error: `The site name ${excerpt(value)} is reserved. Choose another one.` }
  }
  return { name: value }
}

/** Extension (lowercase, without the dot) of the last segment, or '' when there is none. */
function extensionOf(path: string): string {
  const last = path.slice(path.lastIndexOf('/') + 1)
  const dot = last.lastIndexOf('.')
  return dot <= 0 ? '' : last.slice(dot + 1).toLowerCase()
}

/** The fixed content type of a path, or undefined when its extension is not on the allow-list. */
export function contentTypeFor(path: string): string | undefined {
  const ext = extensionOf(path)
  return Object.prototype.hasOwnProperty.call(SITE_CONTENT_TYPES, ext) ? SITE_CONTENT_TYPES[ext] : undefined
}

export type NormalizedPath = { path: string } | { skip: true } | { error: string }

/**
 * Checks one path from an upload. `skip` is returned for entries that are dropped silently
 * (`__MACOSX/...` and any dot-file such as `.DS_Store`); every other problem is an `error` naming the path.
 */
export function normalizeSitePath(raw: unknown, limits: Pick<UploadLimits, 'maxPathLength'>): NormalizedPath {
  if (typeof raw !== 'string' || raw === '') return { error: 'A file has no path.' }
  const label = excerpt(raw)
  if (raw.includes('\\')) return { error: `${label}: a backslash is not allowed in a path.` }
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (code < 32 || code === 127) return { error: `${label}: control characters are not allowed in a path.` }
  }
  if (raw.startsWith('/')) return { error: `${label}: absolute paths are not allowed.` }
  const segments = raw.split('/')
  for (const segment of segments) {
    if (segment === '') return { error: `${label}: an empty path segment is not allowed.` }
    if (segment === '.' || segment === '..') return { error: `${label}: paths may not contain "." or "..".` }
  }
  if (segments[0] === '__MACOSX' || segments.some((segment) => segment.startsWith('.'))) return { skip: true }
  for (const segment of segments) {
    if (!/^[A-Za-z0-9._-]+$/.test(segment)) {
      return { error: `${label}: only letters, digits, ".", "_" and "-" are allowed in a file name.` }
    }
  }
  if (raw.length > limits.maxPathLength) {
    return { error: `${label}: the path is longer than ${limits.maxPathLength} characters (maxPathLength).` }
  }
  return { path: raw }
}

export interface SiteFileInput {
  path: string
  size: number
}

/**
 * Checks a whole upload (after unpacking). Returns the files that remain (same objects, with their
 * normalised `path` and fixed `type`) or an error naming the limit or file. Nothing is partially accepted.
 */
export function checkSiteFiles<T extends SiteFileInput>(
  files: readonly T[],
  limits: UploadLimits,
): { files: Array<T & { type: string }> } | { error: string } {
  let kept: Array<T & { path: string }> = []
  for (const file of files) {
    const result = normalizeSitePath(file.path, limits)
    if ('error' in result) return { error: result.error }
    if ('skip' in result) continue
    kept.push({ ...file, path: result.path })
  }

  // A folder or a zip of a folder has everything under one top folder: strip it when that folder holds the entry page.
  if (!kept.some((file) => file.path === ENTRY_PAGE) && kept.length > 0) {
    const top = kept[0].path.split('/')[0]
    const prefix = `${top}/`
    if (kept.every((file) => file.path.startsWith(prefix)) && kept.some((file) => file.path === `${prefix}${ENTRY_PAGE}`)) {
      kept = kept.map((file) => ({ ...file, path: file.path.slice(prefix.length) }))
    }
  }

  if (kept.length > limits.maxFiles) {
    return { error: `The upload has ${kept.length} files; the limit is ${limits.maxFiles} (maxFiles).` }
  }
  const seen = new Set<string>()
  let total = 0
  const typed: Array<T & { type: string }> = []
  for (const file of kept) {
    const label = excerpt(file.path)
    const depth = file.path.split('/').length
    if (depth > MAX_PATH_DEPTH) return { error: `${label}: folders are nested deeper than ${MAX_PATH_DEPTH} levels.` }
    if (file.path.length > limits.maxPathLength) {
      return { error: `${label}: the path is longer than ${limits.maxPathLength} characters (maxPathLength).` }
    }
    const type = contentTypeFor(file.path)
    if (type === undefined) {
      const ext = extensionOf(file.path)
      return { error: `${label}: the file type ${ext === '' ? '(no extension)' : `".${ext}"`} is not allowed.` }
    }
    if (!Number.isFinite(file.size) || file.size < 0) return { error: `${label}: the file size is invalid.` }
    if (file.size > limits.maxFileBytes) {
      return { error: `${label} is ${file.size} bytes; the limit is ${limits.maxFileBytes} bytes per file (maxFileBytes).` }
    }
    total += file.size
    if (total > limits.maxTotalBytes) {
      return { error: `The files add up to more than ${limits.maxTotalBytes} bytes (maxTotalBytes).` }
    }
    const lower = file.path.toLowerCase()
    if (seen.has(lower)) return { error: `${label}: two files have the same path, ignoring upper and lower case.` }
    seen.add(lower)
    typed.push({ ...file, type })
  }
  for (const lower of seen) {
    const parts = lower.split('/')
    for (let i = 1; i < parts.length; i += 1) {
      if (seen.has(parts.slice(0, i).join('/'))) {
        return { error: `${excerpt(parts.slice(0, i).join('/'))} is both a file and a folder.` }
      }
    }
  }
  if (!typed.some((file) => file.path === ENTRY_PAGE)) {
    return { error: `The entry page ${ENTRY_PAGE} is missing.` }
  }
  return { files: typed }
}
