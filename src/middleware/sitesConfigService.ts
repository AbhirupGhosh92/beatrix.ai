// Sites config, read server-side through the `getConfig` Cloud Function (cms/sites-config.json).
// Missing keys come from the committed example, bad values are replaced by sanitizeSitesConfig, and
// an unreachable function keeps the last good copy or the example.
import 'server-only'
import type { SitesConfig } from '../data/sitesConfig.ts'
import defaults from '../data/sites-config.example.json'
import { SITES_CONFIG_FILE } from '../data/configFiles.ts'
import { isObject, withDefaults, type Json } from '../lib/jsonDefaults.ts'
import { sanitizeSitesConfig } from '../lib/sitesConfigSanitize.ts'
import { configLoader } from './configService.ts'

const example = defaults as unknown as SitesConfig

function parse(content: string): SitesConfig {
  const stored: unknown = JSON.parse(content)
  const merged = withDefaults(defaults as Json, isObject(stored) ? stored : {})
  return sanitizeSitesConfig(merged, example, (message) => console.warn(message))
}

export const getSitesConfig = configLoader<SitesConfig>({
  file: SITES_CONFIG_FILE,
  parse,
  fallback: () => example,
})
