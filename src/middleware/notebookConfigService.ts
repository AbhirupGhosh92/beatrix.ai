// Notebook config, read server-side through the `getConfig` Cloud Function (cms/notebook-config.json).
// Missing keys come from the committed example, bad values are replaced by sanitizeNotebookConfig, and
// an unreachable function keeps the last good copy or the example.
import 'server-only'
import type { NotebookConfig } from '../data/notebookConfig.ts'
import defaults from '../data/notebook-config.example.json'
import { NOTEBOOK_CONFIG_FILE } from '../data/configFiles.ts'
import { isObject, withDefaults, type Json } from '../lib/jsonDefaults.ts'
import { sanitizeNotebookConfig } from '../lib/notebookConfigSanitize.ts'
import { configLoader } from './configService.ts'

const example = defaults as unknown as NotebookConfig

function parse(content: string): NotebookConfig {
  const stored: unknown = JSON.parse(content)
  const merged = withDefaults(defaults as Json, isObject(stored) ? stored : {})
  return sanitizeNotebookConfig(merged, example, (message) => console.warn(message))
}

export const getNotebookConfig = configLoader<NotebookConfig>({
  file: NOTEBOOK_CONFIG_FILE,
  parse,
  fallback: () => example,
})
