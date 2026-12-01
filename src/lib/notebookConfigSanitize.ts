// A CMS typo must never break notebooks: every key is checked on its own and an invalid value is
// replaced by the example's. The same rules are in functions/src/notebookValidation.ts (readNotebookConfig).
import { NOTEBOOK_LIMITS } from '../data/notebookConfig.ts'
import type { NotebookConfig } from '../data/notebookConfig.ts'
import { isObject } from './jsonDefaults.ts'

type Warn = ((message: string) => void) | undefined
type NumericKey = keyof typeof NOTEBOOK_LIMITS
const NUMERIC_KEYS = Object.keys(NOTEBOOK_LIMITS) as NumericKey[]

export function sanitizeNotebookConfig(value: unknown, example: NotebookConfig, warn?: Warn): NotebookConfig {
  const source = isObject(value) ? value : {}
  const out: NotebookConfig = { ...example }

  if (source.enabled !== undefined) {
    if (typeof source.enabled === 'boolean') out.enabled = source.enabled
    else warn?.('notebook-config.json: "enabled" must be true or false, using the example value.')
  }

  for (const key of NUMERIC_KEYS) {
    const candidate = source[key]
    if (candidate === undefined) continue
    const { min, max } = NOTEBOOK_LIMITS[key]
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= min && candidate <= max) {
      out[key] = candidate
    } else {
      warn?.(`notebook-config.json: "${key}" must be a whole number from ${min} to ${max}, using the example value.`)
    }
  }
  return out
}
