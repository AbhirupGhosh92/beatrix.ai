// A CMS typo must never break hosted sites: every key is checked on its own and an invalid value is
// replaced by the example's. The same rules are in functions/src/siteValidation.ts (readSitesConfig).
import { SITES_LIMITS } from '../data/sitesConfig.ts'
import type { SitesConfig } from '../data/sitesConfig.ts'
import { isObject } from './jsonDefaults.ts'

type Warn = ((message: string) => void) | undefined
type NumericKey = keyof typeof SITES_LIMITS
const NUMERIC_KEYS = Object.keys(SITES_LIMITS) as NumericKey[]

export function sanitizeSitesConfig(value: unknown, example: SitesConfig, warn?: Warn): SitesConfig {
  const source = isObject(value) ? value : {}
  const out: SitesConfig = { ...example }

  if (source.enabled !== undefined) {
    if (typeof source.enabled === 'boolean') out.enabled = source.enabled
    else warn?.('sites-config.json: "enabled" must be true or false, using the example value.')
  }

  for (const key of NUMERIC_KEYS) {
    const candidate = source[key]
    if (candidate === undefined) continue
    const { min, max } = SITES_LIMITS[key]
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= min && candidate <= max) {
      out[key] = candidate
    } else {
      warn?.(`sites-config.json: "${key}" must be a whole number from ${min} to ${max}, using the example value.`)
    }
  }

  // Cross-field rule: one file can never be larger than the whole site.
  if (out.maxFileBytes > out.maxTotalBytes) {
    warn?.('sites-config.json: "maxFileBytes" must not exceed "maxTotalBytes", lowering it.')
    out.maxFileBytes = Math.min(example.maxFileBytes, out.maxTotalBytes)
  }
  return out
}
