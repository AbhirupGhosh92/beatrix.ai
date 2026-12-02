// Standard Jupyter notebook format (nbformat 4.5) as the site stores it (OpenSpec change
// real-jupyter-notebooks). A notebook written in JupyterLab is untrusted JSON: sanitizeNotebook builds a
// fresh object from whitelisted fields only, keeps text and four raster image types, replaces an
// output with nothing renderable by a visible notice, and reports what it did. The same file is mirrored
// byte for byte in functions/src/nbformat.ts (import-free, `diff` must be empty).

export const NB_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export type NbImageMime = (typeof NB_IMAGE_MIMES)[number]

export interface NbKernelspec {
  name: string
  display_name: string
  language?: string
}
export interface NbLanguageInfo {
  name: string
  version?: string
}
export interface NbMetadata {
  kernelspec?: NbKernelspec
  language_info?: NbLanguageInfo
}

/** `text/plain` plus at most one of each raster image type, base64 on one line. */
export interface NbData {
  'text/plain'?: string
  'image/png'?: string
  'image/jpeg'?: string
  'image/gif'?: string
  'image/webp'?: string
}

export type NbOutput =
  | { output_type: 'stream'; name: 'stdout' | 'stderr'; text: string }
  | { output_type: 'error'; ename: string; evalue: string; traceback: string[] }
  | { output_type: 'display_data'; data: NbData; metadata: { beatrix?: { notice: true } } }
  | { output_type: 'execute_result'; data: NbData; metadata: Record<string, never>; execution_count: number | null }

export type NbCell =
  | { cell_type: 'markdown'; id: string; metadata: Record<string, never>; source: string }
  | { cell_type: 'raw'; id: string; metadata: Record<string, never>; source: string }
  | {
      cell_type: 'code'
      id: string
      metadata: Record<string, never>
      source: string
      execution_count: number | null
      outputs: NbOutput[]
    }

export interface NbNotebook {
  nbformat: 4
  nbformat_minor: 5
  metadata: NbMetadata
  cells: NbCell[]
}

/** What the sanitiser did, shown to the importer. */
export interface ImportReport {
  cells: number
  /** Outputs that stayed (also those that lost a dropped mime next to a kept one). */
  outputsKept: number
  /** Outputs that had something removed (whole output or a dropped mime type); see removedTypes. */
  outputsRemoved: number
  /** Outputs whose text was cut at the size limit. */
  outputsCut: number
  imagesRemoved: number
  /** Names of what was removed (mime or output type), unique, never content. */
  removedTypes: string[]
}

export interface NbLimits {
  maxCellsPerNotebook: number
  maxImportBytes: number
  maxNotebookBytes: number
  maxCellSourceLength: number
  maxOutputTextBytes: number
  maxImageBytes: number
  maxImagesPerCell: number
  maxOutputsPerCell: number
}

export const DEFAULT_NB_LIMITS: NbLimits = {
  maxCellsPerNotebook: 200,
  maxImportBytes: 5_000_000,
  maxNotebookBytes: 8_000_000,
  maxCellSourceLength: 50_000,
  maxOutputTextBytes: 200_000,
  maxImageBytes: 1_000_000,
  maxImagesPerCell: 10,
  maxOutputsPerCell: 100,
}

/** A read applies no configured limit, so raising nothing hides an old notebook. */
const NO_LIMITS: NbLimits = {
  maxCellsPerNotebook: Infinity,
  maxImportBytes: Infinity,
  maxNotebookBytes: Infinity,
  maxCellSourceLength: Infinity,
  maxOutputTextBytes: Infinity,
  maxImageBytes: Infinity,
  maxImagesPerCell: Infinity,
  maxOutputsPerCell: Infinity,
}

export const NB_CELL_ID = /^[A-Za-z0-9_-]{1,64}$/
const MIME_NAME = /^[a-z0-9.+/-]{1,60}$/
const MAX_EXECUTION_COUNT = 1_000_000_000
const MAX_SHORT_TEXT = 1000
const MAX_TRACEBACK_LINES = 500
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function has(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function own(obj: Record<string, unknown>, key: string): unknown {
  return has(obj, key) ? obj[key] : undefined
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

/** The longest prefix of `text` that fits in `maxBytes` of UTF-8, never splitting a surrogate pair. */
export function cutUtf8(text: string, maxBytes: number): string {
  if (utf8Length(text) <= maxBytes) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (utf8Length(text.slice(0, mid)) <= maxBytes) lo = mid
    else hi = mid - 1
  }
  if (lo > 0) {
    const c = text.charCodeAt(lo - 1)
    if (c >= 0xd800 && c <= 0xdbff) lo--
  }
  return text.slice(0, lo)
}

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[@-Z\\-_]/g
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g

/** Removes ANSI escape sequences and C0 control characters except newline and tab. */
export function cleanText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(ANSI, '').replace(CONTROL, '')
}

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

/** Text from a string or a list of strings (nbformat allows both), or null for anything else. */
function joinText(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    let out = ''
    for (const part of value) {
      if (typeof part !== 'string') return null
      out += part
    }
    return out
  }
  return null
}

function typeName(name: string): string {
  const lower = name.toLowerCase()
  return MIME_NAME.test(lower) ? lower : 'other'
}

export const NOTICE_REMOVED = '[output removed: '

function notice(text: string): NbOutput {
  return { output_type: 'display_data', data: { 'text/plain': text }, metadata: { beatrix: { notice: true } } }
}

interface Ctx {
  limits: NbLimits
  stored: boolean
  report: ImportReport
}

function note(ctx: Ctx, name: string): void {
  const n = typeName(name)
  if (!ctx.report.removedTypes.includes(n)) ctx.report.removedTypes.push(n)
}

function sanitizeData(raw: unknown, ctx: Ctx, imagesLeft: { n: number }): { data: NbData; cut: boolean; dropped: string[] } {
  const data: NbData = {}
  const dropped: string[] = []
  let cut = false
  if (!isObject(raw)) return { data, cut, dropped }
  for (const key of Object.keys(raw)) {
    if (key !== 'text/plain' && !(NB_IMAGE_MIMES as readonly string[]).includes(key)) dropped.push(typeName(key))
  }
  const plain = joinText(own(raw, 'text/plain'))
  if (plain !== null) {
    let text = cleanText(plain)
    if (utf8Length(text) > ctx.limits.maxOutputTextBytes) {
      text = cutUtf8(text, ctx.limits.maxOutputTextBytes)
      cut = true
    }
    data['text/plain'] = text
  }
  for (const mime of NB_IMAGE_MIMES) {
    const value = own(raw, mime)
    if (value === undefined) continue
    const joined = joinText(value)
    const b64 = joined === null ? '' : joined.replace(/\s+/g, '')
    const size = base64Bytes(b64)
    if (size === null || size > ctx.limits.maxImageBytes || !imageMatchesMime(mime, b64) || imagesLeft.n <= 0) {
      ctx.report.imagesRemoved++
      dropped.push(mime)
      continue
    }
    imagesLeft.n--
    data[mime] = b64
  }
  return { data, cut, dropped }
}

function sanitizeOutput(raw: unknown, ctx: Ctx, imagesLeft: { n: number }): NbOutput[] {
  const { limits, report } = ctx
  if (!isObject(raw)) {
    report.outputsRemoved++
    note(ctx, 'other')
    return [notice(`${NOTICE_REMOVED}other]`)]
  }
  const type = own(raw, 'output_type')
  const cutNotice = (): NbOutput => notice(`[output cut: over the limit of ${limits.maxOutputTextBytes} bytes]`)
  if (type === 'stream') {
    const joined = joinText(own(raw, 'text'))
    let text = cleanText(joined ?? '')
    const name = own(raw, 'name') === 'stderr' ? 'stderr' : 'stdout'
    report.outputsKept++
    if (utf8Length(text) > limits.maxOutputTextBytes) {
      text = cutUtf8(text, limits.maxOutputTextBytes)
      report.outputsCut++
      return [{ output_type: 'stream', name, text }, cutNotice()]
    }
    return [{ output_type: 'stream', name, text }]
  }
  if (type === 'error') {
    const short = (v: unknown) => cutUtf8(cleanText(typeof v === 'string' ? v : ''), MAX_SHORT_TEXT)
    const lines = own(raw, 'traceback')
    const source: unknown[] = Array.isArray(lines) ? lines : typeof lines === 'string' ? [lines] : []
    const traceback: string[] = []
    let used = 0
    let cut = false
    for (const line of source.slice(0, MAX_TRACEBACK_LINES)) {
      if (typeof line !== 'string') continue
      const text = cleanText(line)
      const size = utf8Length(text)
      if (used + size > limits.maxOutputTextBytes) {
        const room = limits.maxOutputTextBytes - used
        if (room > 0) traceback.push(cutUtf8(text, room))
        cut = true
        break
      }
      used += size
      traceback.push(text)
    }
    if (source.length > MAX_TRACEBACK_LINES) cut = true
    report.outputsKept++
    const out: NbOutput = { output_type: 'error', ename: short(own(raw, 'ename')), evalue: short(own(raw, 'evalue')), traceback }
    if (cut) {
      report.outputsCut++
      return [out, cutNotice()]
    }
    return [out]
  }
  if (type === 'display_data' || type === 'execute_result') {
    const { data, cut, dropped } = sanitizeData(own(raw, 'data'), ctx, imagesLeft)
    const renderable = Object.keys(data).length > 0
    if (ctx.stored && type === 'display_data' && !renderable) return []
    const meta = own(raw, 'metadata')
    const isNotice =
      ctx.stored &&
      type === 'display_data' &&
      isObject(meta) &&
      isObject(own(meta, 'beatrix')) &&
      own(own(meta, 'beatrix') as Record<string, unknown>, 'notice') === true &&
      Object.keys(data).length === 1 &&
      data['text/plain'] !== undefined
    if (isNotice) return [notice(data['text/plain'] as string)]
    if (!renderable) {
      report.outputsRemoved++
      const names = dropped.length ? dropped : [typeName(String(type))]
      for (const n of names) note(ctx, n)
      return [notice(`${NOTICE_REMOVED}${[...new Set(names)].join(', ')}]`)]
    }
    report.outputsKept++
    if (dropped.length) {
      report.outputsRemoved++
      for (const n of dropped) note(ctx, n)
    }
    if (cut) report.outputsCut++
    const out: NbOutput =
      type === 'execute_result'
        ? {
            output_type: 'execute_result',
            data,
            metadata: {},
            execution_count: countOf(own(raw, 'execution_count')),
          }
        : { output_type: 'display_data', data, metadata: {} }
    return cut ? [out, cutNotice()] : [out]
  }
  const name = typeof type === 'string' ? typeName(type) : 'other'
  report.outputsRemoved++
  note(ctx, name)
  return [notice(`${NOTICE_REMOVED}${name}]`)]
}

function countOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_EXECUTION_COUNT ? value : null
}

function shortText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? cutUtf8(cleanText(value), 200) : null
}

function sanitizeMetadata(raw: unknown): NbMetadata {
  const out: NbMetadata = {}
  if (!isObject(raw)) return out
  const spec = own(raw, 'kernelspec')
  if (isObject(spec)) {
    const name = shortText(own(spec, 'name'))
    const displayName = shortText(own(spec, 'display_name'))
    if (name !== null && displayName !== null) {
      out.kernelspec = { name, display_name: displayName }
      const language = shortText(own(spec, 'language'))
      if (language !== null) out.kernelspec.language = language
    }
  }
  const info = own(raw, 'language_info')
  if (isObject(info)) {
    const name = shortText(own(info, 'name'))
    if (name !== null) {
      out.language_info = { name }
      const version = shortText(own(info, 'version'))
      if (version !== null) out.language_info.version = version
    }
  }
  return out
}

/** The shared output sanitiser for one code cell: per-output and per-cell limits, notices for what is dropped. */
function sanitizeOutputList(rawOutputs: unknown, ctx: Ctx): NbOutput[] {
  const { limits } = ctx
  const list: unknown[] = Array.isArray(rawOutputs) ? rawOutputs : []
  const outputs: NbOutput[] = []
  const imagesLeft = { n: limits.maxImagesPerCell }
  list.forEach((item, i) => {
    if (i >= limits.maxOutputsPerCell) {
      ctx.report.outputsRemoved++
      note(ctx, 'too-many-outputs')
      return
    }
    for (const out of sanitizeOutput(item, ctx, imagesLeft)) outputs.push(out)
  })
  if (list.length > limits.maxOutputsPerCell) {
    outputs.push(notice(`${NOTICE_REMOVED}${list.length - limits.maxOutputsPerCell} more outputs, over the limit of ${limits.maxOutputsPerCell} per cell]`))
  }
  return outputs
}

function build(raw: unknown, limits: NbLimits, stored: boolean): { notebook: NbNotebook; report: ImportReport } {
  if (!isObject(raw)) throw new Error('The file is not a Jupyter notebook (it is not a JSON object).')
  const version = own(raw, 'nbformat')
  if (version !== 4) {
    throw new Error(
      `Only nbformat 4 notebooks are supported (this file is nbformat ${typeof version === 'number' ? version : 'unknown'}). Version 3 and earlier are not supported; open it in JupyterLab and save it again.`,
    )
  }
  const cellsRaw = own(raw, 'cells')
  if (!Array.isArray(cellsRaw)) throw new Error('The file is not a Jupyter notebook (it has no list of cells).')
  if (cellsRaw.length > limits.maxCellsPerNotebook) {
    throw new Error(`The notebook has ${cellsRaw.length} cells; the limit is ${limits.maxCellsPerNotebook} (maxCellsPerNotebook).`)
  }
  if (!stored && Number.isFinite(limits.maxImportBytes)) {
    const size = utf8Length(JSON.stringify(raw))
    if (size > limits.maxImportBytes) {
      throw new Error(`The file is ${size} bytes; the import limit is ${limits.maxImportBytes} bytes (maxImportBytes). Clear outputs in JupyterLab (Kernel > Restart and Clear Outputs) or save a lighter file.`)
    }
  }
  const ctx: Ctx = {
    limits,
    stored,
    report: { cells: 0, outputsKept: 0, outputsRemoved: 0, outputsCut: 0, imagesRemoved: 0, removedTypes: [] },
  }

  // Ids first: a valid, not yet used id stays, every other cell gets a generated one.
  const used = new Set<string>()
  const ids: (string | null)[] = cellsRaw.map((cell) => {
    const id = isObject(cell) ? own(cell, 'id') : undefined
    if (typeof id === 'string' && NB_CELL_ID.test(id) && !used.has(id)) {
      used.add(id)
      return id
    }
    return null
  })
  let counter = 0
  const nextId = (): string => {
    let id: string
    do {
      counter++
      id = `cell-${counter}`
    } while (used.has(id))
    used.add(id)
    return id
  }

  const cells: NbCell[] = []
  cellsRaw.forEach((raw: unknown, index: number) => {
    const where = `cell ${index + 1}`
    if (!isObject(raw)) throw new Error(`The notebook is not valid (${where} is not an object).`)
    const kind = own(raw, 'cell_type')
    if (kind !== 'markdown' && kind !== 'raw' && kind !== 'code') {
      throw new Error(`The notebook is not valid (${where} has an unknown cell_type "${typeof kind === 'string' ? cutUtf8(cleanText(kind), 40) : typeof kind}").`)
    }
    const joined = own(raw, 'source') === undefined ? '' : joinText(own(raw, 'source'))
    if (joined === null) throw new Error(`The notebook is not valid (the source of ${where} is not text).`)
    const source = cleanText(joined)
    if (charCount(source) > limits.maxCellSourceLength) {
      throw new Error(`The source of ${where} is over the limit of ${limits.maxCellSourceLength} characters (maxCellSourceLength).`)
    }
    const id = ids[index] ?? nextId()
    if (kind !== 'code') {
      cells.push({ cell_type: kind, id, metadata: {}, source })
      return
    }
    const outputs = sanitizeOutputList(own(raw, 'outputs'), ctx)
    cells.push({ cell_type: 'code', id, metadata: {}, source, execution_count: countOf(own(raw, 'execution_count')), outputs })
  })
  ctx.report.cells = cells.length

  const notebook: NbNotebook = { nbformat: 4, nbformat_minor: 5, metadata: sanitizeMetadata(own(raw, 'metadata')), cells }
  if (Number.isFinite(limits.maxNotebookBytes)) {
    const size = utf8Length(JSON.stringify(notebook))
    if (size > limits.maxNotebookBytes) {
      throw new Error(`The cleaned notebook is ${size} bytes; the limit is ${limits.maxNotebookBytes} bytes (maxNotebookBytes).`)
    }
  }
  return { notebook, report: ctx.report }
}

/**
 * Imports a parsed .ipynb: checks it, drops everything that is not whitelisted and returns the clean
 * notebook with a report. Throws an Error with a named reason for a file that cannot be used.
 */
export function sanitizeNotebook(raw: unknown, limits: NbLimits): { notebook: NbNotebook; report: ImportReport } {
  return build(raw, limits, false)
}

/** Structure-only check of a stored notebook on every read; returns a clean copy or throws. */
export function parseStoredNotebook(value: unknown): NbNotebook {
  return build(value, NO_LIMITS, true).notebook
}

/** A valid stored notebook with one empty code cell. */
export function blankNotebook(): NbNotebook {
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [{ cell_type: 'code', id: 'cell-1', metadata: {}, source: '', execution_count: null, outputs: [] }],
  }
}

/** One cell as the editor sends it; `outputs` is present only to replace (or, as `[]`, clear) a code cell's outputs. */
export interface NbCellEdit {
  id: string
  cell_type: 'markdown' | 'raw' | 'code'
  source: string
  outputs?: unknown[]
  execution_count?: number | null
}

function copyOutputs(outputs: NbOutput[]): NbOutput[] {
  return JSON.parse(JSON.stringify(outputs)) as NbOutput[]
}

/**
 * Applies a cell-level edit list to a stored notebook: order from the edits, stored outputs, execution
 * count and notice flags kept for known ids unless the edit carries `outputs` (sanitised like an import,
 * notice flag not trusted). Throws an Error naming the problem or limit; nothing is returned then.
 */
export function applyEdits(stored: NbNotebook, edits: unknown, limits: NbLimits): { notebook: NbNotebook; report: ImportReport } {
  if (!Array.isArray(edits)) throw new Error('The cells are not a list.')
  if (edits.length > limits.maxCellsPerNotebook) {
    throw new Error(`The notebook has ${edits.length} cells; the limit is ${limits.maxCellsPerNotebook} (maxCellsPerNotebook).`)
  }
  const known = new Map<string, NbCell>()
  for (const c of stored.cells) known.set(c.id, c)
  const ctx: Ctx = {
    limits,
    stored: false,
    report: { cells: 0, outputsKept: 0, outputsRemoved: 0, outputsCut: 0, imagesRemoved: 0, removedTypes: [] },
  }
  const used = new Set<string>()
  const ids: (string | null)[] = edits.map((edit) => {
    const id = isObject(edit) ? own(edit, 'id') : undefined
    if (typeof id === 'string' && NB_CELL_ID.test(id) && !used.has(id)) {
      used.add(id)
      return id
    }
    return null
  })
  let counter = 0
  const nextId = (): string => {
    let id: string
    do {
      counter++
      id = `cell-${counter}`
    } while (used.has(id) || known.has(id))
    used.add(id)
    return id
  }
  const cells: NbCell[] = []
  edits.forEach((edit: unknown, index: number) => {
    const where = `cell ${index + 1}`
    if (!isObject(edit)) throw new Error(`The cells are not valid (${where} is not an object).`)
    const kind = own(edit, 'cell_type')
    if (kind !== 'markdown' && kind !== 'raw' && kind !== 'code') {
      throw new Error(`The cells are not valid (${where} has an unknown cell_type "${typeof kind === 'string' ? cutUtf8(cleanText(kind), 40) : typeof kind}").`)
    }
    const rawSource = own(edit, 'source')
    if (typeof rawSource !== 'string') throw new Error(`The cells are not valid (the source of ${where} is not text).`)
    const source = cleanText(rawSource)
    if (charCount(source) > limits.maxCellSourceLength) {
      throw new Error(`The source of ${where} is over the limit of ${limits.maxCellSourceLength} characters (maxCellSourceLength).`)
    }
    const knownId = ids[index]
    const id = knownId ?? nextId()
    if (kind !== 'code') {
      cells.push({ cell_type: kind, id, metadata: {}, source })
      return
    }
    const provided = own(edit, 'outputs')
    if (provided !== undefined) {
      if (!Array.isArray(provided)) throw new Error(`The cells are not valid (the outputs of ${where} are not a list).`)
      const outputs = sanitizeOutputList(provided, ctx)
      cells.push({
        cell_type: 'code',
        id,
        metadata: {},
        source,
        execution_count: provided.length === 0 ? null : countOf(own(edit, 'execution_count')),
        outputs,
      })
      return
    }
    const old = knownId === null ? undefined : known.get(knownId)
    if (old !== undefined && old.cell_type === 'code') {
      cells.push({ cell_type: 'code', id, metadata: {}, source, execution_count: old.execution_count, outputs: copyOutputs(old.outputs) })
      return
    }
    cells.push({ cell_type: 'code', id, metadata: {}, source, execution_count: null, outputs: [] })
  })
  ctx.report.cells = cells.length
  const candidate: NbNotebook = { nbformat: 4, nbformat_minor: 5, metadata: sanitizeMetadata(stored.metadata), cells }
  if (Number.isFinite(limits.maxNotebookBytes)) {
    const size = utf8Length(JSON.stringify(candidate))
    if (size > limits.maxNotebookBytes) {
      throw new Error(`The notebook is ${size} bytes; the limit is ${limits.maxNotebookBytes} bytes (maxNotebookBytes).`)
    }
  }
  return { notebook: parseStoredNotebook(candidate), report: ctx.report }
}

/** Splits text into the conventional nbformat line list (each line keeps its newline). */
export function toLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/** The standard file for JupyterLab: source and text as line lists, every nbformat 4.5 required field. */
export function exportNotebook(notebook: NbNotebook): Record<string, unknown> {
  const cells = notebook.cells.map((cell) => {
    if (cell.cell_type !== 'code') {
      return { cell_type: cell.cell_type, id: cell.id, metadata: {}, source: toLines(cell.source) }
    }
    return {
      cell_type: 'code',
      id: cell.id,
      metadata: {},
      source: toLines(cell.source),
      execution_count: cell.execution_count,
      outputs: cell.outputs.map((o) => {
        switch (o.output_type) {
          case 'stream':
            return { output_type: 'stream', name: o.name, text: toLines(o.text) }
          case 'error':
            return { output_type: 'error', ename: o.ename, evalue: o.evalue, traceback: [...o.traceback] }
          case 'display_data':
            return { output_type: 'display_data', data: exportData(o.data), metadata: o.metadata.beatrix ? { beatrix: { notice: true } } : {} }
          default:
            return { output_type: 'execute_result', data: exportData(o.data), metadata: {}, execution_count: o.execution_count }
        }
      }),
    }
  })
  return { nbformat: 4, nbformat_minor: 5, metadata: { ...notebook.metadata }, cells }
}

function exportData(data: NbData): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  if (data['text/plain'] !== undefined) out['text/plain'] = toLines(data['text/plain'])
  for (const mime of NB_IMAGE_MIMES) {
    const value = data[mime]
    if (value !== undefined) out[mime] = value
  }
  return out
}
