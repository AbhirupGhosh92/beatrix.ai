// The file name a notebook gets in a local JupyterLab (OpenSpec change jupyterlab-file-name). One pure
// validator shared by the browser form, the hand-off server and the function; the same file is mirrored
// byte for byte in functions/src/jupyterFileName.ts (import-free, `diff` must be empty).
// A reason is always one of the fixed texts below and never contains the input.

export const MAX_FILE_NAME_LENGTH = 100
const SUFFIX = '.ipynb'

export type JupyterFileNameResult = { ok: true; name: string | null } | { ok: false; reason: string }

export const FILE_NAME_REASONS = {
  notText: 'The file name must be text.',
  characters: 'Use only letters, digits, spaces, dots, dashes and underscores.',
  start: 'The file name must start with a letter, a digit or an underscore.',
  dots: 'The file name cannot contain two dots in a row.',
  stemEdge: 'The name cannot start or end with a space or a dot before .ipynb.',
  empty: 'The file name needs a name before .ipynb.',
  tooLong: `The file name can be at most ${MAX_FILE_NAME_LENGTH} characters, including .ipynb.`,
  reserved: 'This file name pattern is reserved for automatic names. Choose another.',
} as const

const RESERVED = /__[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** Empty text means the automatic name (`name: null`); otherwise the normalised name with `.ipynb`. */
export function parseJupyterFileName(text: unknown): JupyterFileNameResult {
  if (typeof text !== 'string') return { ok: false, reason: FILE_NAME_REASONS.notText }
  const trimmed = text.trim()
  if (trimmed === '') return { ok: true, name: null }
  if (!/^[A-Za-z0-9._ -]+$/.test(trimmed)) return { ok: false, reason: FILE_NAME_REASONS.characters }
  if (!/^[A-Za-z0-9_]/.test(trimmed)) return { ok: false, reason: FILE_NAME_REASONS.start }
  if (trimmed.includes('..')) return { ok: false, reason: FILE_NAME_REASONS.dots }
  const stem = trimmed.toLowerCase().endsWith(SUFFIX) ? trimmed.slice(0, -SUFFIX.length) : trimmed
  if (stem === '') return { ok: false, reason: FILE_NAME_REASONS.empty }
  if (/^[ .]|[ .]$/.test(stem)) return { ok: false, reason: FILE_NAME_REASONS.stemEdge }
  const name = stem + SUFFIX
  if (name.length > MAX_FILE_NAME_LENGTH) return { ok: false, reason: FILE_NAME_REASONS.tooLong }
  if (RESERVED.test(name)) return { ok: false, reason: FILE_NAME_REASONS.reserved }
  return { ok: true, name }
}

/** Key to compare names for uniqueness: JupyterLab may run on a case-insensitive filesystem. */
export const fileNameKey = (name: string): string => name.toLowerCase()
