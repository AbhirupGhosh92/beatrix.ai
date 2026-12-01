// The notebook's stored format: a closed JSON schema, validated on the server (save, publish, public
// read) and again by the renderer. There is no html, svg, javascript or widget output type at all, so
// unsafe output has no stored representation, and nothing about the runner is stored. This file is
// copied byte-for-byte to functions/src/notebookDoc.ts (functions/ is its own package); keep the two
// identical (scripts/check-notebook-doc.mjs fails when they differ). It has no imports on purpose.

export const NOTEBOOK_FORMAT = 'beatrix-notebook'
export const NOTEBOOK_VERSION = 1
export const NOTEBOOK_LANGUAGE = 'python'

export const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export type ImageMime = (typeof IMAGE_MIMES)[number]

export type Output =
  | { type: 'stream'; name: 'stdout' | 'stderr'; text: string }
  | { type: 'result'; text: string }
  | { type: 'error'; name: string; message: string; traceback: string }
  | { type: 'table'; columns: string[]; rows: string[][]; truncated?: boolean }
  | { type: 'image'; mime: ImageMime; dataBase64: string }
  | { type: 'notice'; text: string }

export type Cell =
  | { id: string; type: 'text'; source: string }
  | { id: string; type: 'code'; source: string; executionCount: number | null; outputs: Output[] }

export interface Notebook {
  format: typeof NOTEBOOK_FORMAT
  version: typeof NOTEBOOK_VERSION
  language: typeof NOTEBOOK_LANGUAGE
  cells: Cell[]
}

/** What any runner returns for one code cell. */
export interface RunResult {
  status: 'ok' | 'error' | 'interrupted' | 'timeout'
  executionCount: number | null
  outputs: Output[]
}

/** Limits applied on save and publish; reads pass none (structure only), so raising nothing hides old notebooks. */
export interface NotebookLimits {
  maxCellsPerNotebook: number
  maxNotebookBytes: number
  maxCellSourceLength: number
  /** Bytes (UTF-8) of any one text field of an output. */
  maxOutputTextBytes: number
  /** Decoded bytes of one image. */
  maxImageBytes: number
  maxImagesPerCell: number
  maxTableRows: number
  maxTableColumns: number
}

export const DEFAULT_NOTEBOOK_LIMITS: NotebookLimits = {
  maxCellsPerNotebook: 200,
  maxNotebookBytes: 8_000_000,
  maxCellSourceLength: 50_000,
  maxOutputTextBytes: 200_000,
  maxImageBytes: 1_000_000,
  maxImagesPerCell: 10,
  maxTableRows: 200,
  maxTableColumns: 50,
}

export const CELL_ID = /^[A-Za-z0-9_-]{1,40}$/
export const MAX_EXECUTION_COUNT = 1_000_000_000
/** Fixed sanity caps for structure that no config limits (a read applies only these). */
export const MAX_ERROR_NAME_LENGTH = 200
export const MAX_OUTPUTS_PER_CELL = 1000

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function charCount(text: string): number {
  return Array.from(text).length
}

/** UTF-8 length of a string without TextEncoder (this file has no dependencies). */
export function utf8Length(text: string): number {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4
        i++
      } else n += 3
    } else n += 3
  }
  return n
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** Decoded byte length of a canonical base64 string, or null when it is not canonical base64. */
export function base64Bytes(data: string): number | null {
  if (data === '' || data.length % 4 !== 0 || !BASE64.test(data)) return null
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return (data.length / 4) * 3 - pad
}

/** True when the first bytes of the decoded data are the signature of the claimed raster type. */
export function imageMatchesMime(mime: string, data: string): boolean {
  let head: string
  try {
    head = atob(data.slice(0, 16))
  } catch {
    return false
  }
  const at = (i: number) => head.charCodeAt(i)
  const starts = (sig: string, offset = 0) => head.length >= offset + sig.length && head.slice(offset, offset + sig.length) === sig
  switch (mime) {
    case 'image/png':
      return starts('\x89PNG\r\n\x1a\n')
    case 'image/jpeg':
      return head.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff
    case 'image/gif':
      return starts('GIF87a') || starts('GIF89a')
    case 'image/webp':
      return starts('RIFF') && starts('WEBP', 8)
    default:
      return false
  }
}

function exactKeys(raw: Record<string, unknown>, allowed: string[], where: string): void {
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) throw new Error(`The notebook is not valid (unknown field "${key}" in ${where}).`)
  }
}

function textField(value: unknown, field: string, where: string, limits: NotebookLimits | undefined): string {
  if (typeof value !== 'string') throw new Error(`The notebook is not valid (${field} of ${where} must be text).`)
  if (limits && utf8Length(value) > limits.maxOutputTextBytes) {
    throw new Error(`An output of ${where} is over the limit of ${limits.maxOutputTextBytes} bytes (maxOutputTextBytes).`)
  }
  return value
}

function checkOutput(raw: unknown, where: string, limits: NotebookLimits | undefined): Output {
  if (!isObject(raw) || typeof raw.type !== 'string') throw new Error(`The notebook is not valid (output of ${where}).`)
  switch (raw.type) {
    case 'stream': {
      exactKeys(raw, ['type', 'name', 'text'], `an output of ${where}`)
      if (raw.name !== 'stdout' && raw.name !== 'stderr') throw new Error(`The notebook is not valid (stream name in ${where}).`)
      return { type: 'stream', name: raw.name, text: textField(raw.text, 'text', where, limits) }
    }
    case 'result':
    case 'notice': {
      exactKeys(raw, ['type', 'text'], `an output of ${where}`)
      return { type: raw.type, text: textField(raw.text, 'text', where, limits) }
    }
    case 'error': {
      exactKeys(raw, ['type', 'name', 'message', 'traceback'], `an output of ${where}`)
      const name = textField(raw.name, 'name', where, limits)
      if (charCount(name) > MAX_ERROR_NAME_LENGTH) throw new Error(`The notebook is not valid (error name in ${where} is too long).`)
      return {
        type: 'error',
        name,
        message: textField(raw.message, 'message', where, limits),
        traceback: textField(raw.traceback, 'traceback', where, limits),
      }
    }
    case 'table': {
      exactKeys(raw, ['type', 'columns', 'rows', 'truncated'], `an output of ${where}`)
      const { columns, rows } = raw
      if (!Array.isArray(columns) || !Array.isArray(rows)) throw new Error(`The notebook is not valid (table in ${where}).`)
      if (limits && columns.length > limits.maxTableColumns) {
        throw new Error(`A table in ${where} has more than ${limits.maxTableColumns} columns (maxTableColumns).`)
      }
      if (limits && rows.length > limits.maxTableRows) {
        throw new Error(`A table in ${where} has more than ${limits.maxTableRows} rows (maxTableRows).`)
      }
      let bytes = 0
      const check = (cell: unknown): string => {
        if (typeof cell !== 'string') throw new Error(`The notebook is not valid (table cells in ${where} must be text).`)
        bytes += utf8Length(cell)
        return cell
      }
      const cols = columns.map(check)
      const body = rows.map((row) => {
        if (!Array.isArray(row) || row.length !== cols.length) {
          throw new Error(`The notebook is not valid (a table row in ${where} does not match the columns).`)
        }
        return row.map(check)
      })
      if (limits && bytes > limits.maxOutputTextBytes) {
        throw new Error(`A table in ${where} is over the limit of ${limits.maxOutputTextBytes} bytes (maxOutputTextBytes).`)
      }
      if (raw.truncated !== undefined && typeof raw.truncated !== 'boolean') {
        throw new Error(`The notebook is not valid (table truncated flag in ${where}).`)
      }
      const out: Output = { type: 'table', columns: cols, rows: body }
      if (raw.truncated === true) out.truncated = true
      return out
    }
    case 'image': {
      exactKeys(raw, ['type', 'mime', 'dataBase64'], `an output of ${where}`)
      const { mime, dataBase64 } = raw
      if (typeof mime !== 'string' || !(IMAGE_MIMES as readonly string[]).includes(mime)) {
        throw new Error(`The notebook is not valid (image type "${String(mime)}" in ${where}; only png, jpeg, gif and webp).`)
      }
      if (typeof dataBase64 !== 'string') throw new Error(`The notebook is not valid (image data in ${where}).`)
      const size = base64Bytes(dataBase64)
      if (size === null) throw new Error(`The notebook is not valid (image data in ${where} is not base64).`)
      if (!imageMatchesMime(mime, dataBase64)) {
        throw new Error(`An image in ${where} is not a real ${mime} file.`)
      }
      if (limits && size > limits.maxImageBytes) {
        throw new Error(`An image in ${where} is over the limit of ${limits.maxImageBytes} bytes (maxImageBytes).`)
      }
      return { type: 'image', mime: mime as ImageMime, dataBase64 }
    }
    default:
      throw new Error(`The notebook is not valid (unknown output type "${raw.type}" in ${where}).`)
  }
}

/**
 * Checks a notebook against the closed schema and returns a clean copy with only the known fields.
 * With `limits` (save and publish) the configured limits apply and a message names the one exceeded;
 * without (a read) only the structure, ids and image bytes are checked. Throws an Error otherwise.
 */
export function validateNotebook(value: unknown, limits?: NotebookLimits): Notebook {
  if (!isObject(value)) throw new Error('The notebook is not valid.')
  exactKeys(value, ['format', 'version', 'language', 'cells'], 'the notebook')
  if (value.format !== NOTEBOOK_FORMAT) throw new Error('The notebook is not valid (format).')
  if (value.version !== NOTEBOOK_VERSION) throw new Error('The notebook is not valid (version).')
  if (value.language !== NOTEBOOK_LANGUAGE) throw new Error('The notebook is not valid (language).')
  if (!Array.isArray(value.cells)) throw new Error('The notebook is not valid (cells).')
  if (limits && value.cells.length > limits.maxCellsPerNotebook) {
    throw new Error(`The notebook has more than ${limits.maxCellsPerNotebook} cells (maxCellsPerNotebook).`)
  }

  const seen = new Set<string>()
  const cells: Cell[] = value.cells.map((raw: unknown, index: number) => {
    if (!isObject(raw)) throw new Error(`The notebook is not valid (cell ${index + 1}).`)
    const id = raw.id
    if (typeof id !== 'string' || !CELL_ID.test(id)) {
      throw new Error(`The notebook is not valid (cell ${index + 1} needs an id of 1-40 letters, digits, "_" or "-").`)
    }
    if (seen.has(id)) throw new Error(`The notebook is not valid (duplicate cell id "${id}").`)
    seen.add(id)
    const where = `cell "${id}"`
    if (typeof raw.source !== 'string') throw new Error(`The notebook is not valid (source of ${where}).`)
    if (limits && charCount(raw.source) > limits.maxCellSourceLength) {
      throw new Error(`The source of ${where} is over the limit of ${limits.maxCellSourceLength} characters (maxCellSourceLength).`)
    }
    if (raw.type === 'text') {
      exactKeys(raw, ['id', 'type', 'source'], where)
      return { id, type: 'text', source: raw.source }
    }
    if (raw.type !== 'code') throw new Error(`The notebook is not valid (type of ${where}).`)
    exactKeys(raw, ['id', 'type', 'source', 'executionCount', 'outputs'], where)
    const count = raw.executionCount
    if (count !== null && (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > MAX_EXECUTION_COUNT)) {
      throw new Error(`The notebook is not valid (executionCount of ${where}).`)
    }
    if (!Array.isArray(raw.outputs) || raw.outputs.length > MAX_OUTPUTS_PER_CELL) {
      throw new Error(`The notebook is not valid (outputs of ${where}).`)
    }
    const outputs = raw.outputs.map((o: unknown) => checkOutput(o, where, limits))
    if (limits) {
      const images = outputs.filter((o) => o.type === 'image').length
      if (images > limits.maxImagesPerCell) {
        throw new Error(`${where} has more than ${limits.maxImagesPerCell} images (maxImagesPerCell).`)
      }
    }
    return { id, type: 'code', source: raw.source, executionCount: count, outputs }
  })

  const notebook: Notebook = { format: NOTEBOOK_FORMAT, version: NOTEBOOK_VERSION, language: NOTEBOOK_LANGUAGE, cells }
  if (limits) {
    const bytes = utf8Length(JSON.stringify(notebook))
    if (bytes > limits.maxNotebookBytes) {
      throw new Error(`The notebook is over the limit of ${limits.maxNotebookBytes} bytes (maxNotebookBytes).`)
    }
  }
  return notebook
}

/** A stored notebook on a read path: structure only, no limits applied. */
export function parseStoredNotebook(value: unknown): Notebook {
  return validateNotebook(value)
}

/** The default description: the first non-empty text cell, whitespace collapsed, cut at a word, `n` code points at most. */
export function docExcerpt(notebook: Notebook, n: number): string {
  const first = notebook.cells.find((c) => c.type === 'text' && c.source.trim() !== '')
  const chars = Array.from((first?.source ?? '').replace(/\s+/g, ' ').trim())
  if (chars.length <= n) return chars.join('')
  const cut = chars.slice(0, n)
  const space = cut.lastIndexOf(' ')
  return `${(space > n * 0.6 ? cut.slice(0, space) : cut).join('').trimEnd()}…`
}
