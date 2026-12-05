#!/usr/bin/env node
// Parity check for sites-config.json: the Next.js sanitizer and the function's readSitesConfig must
// give identical results for missing, wrong-type, out-of-range and cross-field-invalid values, and
// both config file lists must agree. Build the functions first: npm run functions:build.
// Run: node --experimental-strip-types --no-warnings scripts/check-sites-config.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'functions', 'package.json'))
const { readSitesConfig, SITES_DEFAULTS, SITES_RANGES } = require('./lib/siteValidation.js')
const cms = require('./lib/cms.js')
const { sanitizeSitesConfig } = await import('../src/lib/sitesConfigSanitize.ts')
const { SITES_LIMITS } = await import('../src/data/sitesConfig.ts')
const configFiles = await import('../src/data/configFiles.ts')
const example = JSON.parse(readFileSync(path.join(root, 'src/data/sites-config.example.json'), 'utf8'))

const { enabled, ...exampleNumbers } = example
assert.equal(enabled, true)
assert.deepEqual(SITES_DEFAULTS, exampleNumbers, 'function defaults equal the example')
assert.deepEqual(SITES_RANGES, SITES_LIMITS, 'ranges are identical')
for (const [key, value] of Object.entries(exampleNumbers)) {
  const { min, max } = SITES_LIMITS[key]
  assert.ok(value >= min && value <= max, `example ${key} in range`)
}
assert.ok(example.maxFileBytes <= example.maxTotalBytes)

const web = (value) => {
  const rest = { ...sanitizeSitesConfig(value, example) }
  delete rest.enabled
  return rest
}

const cases = [
  ['undefined', undefined],
  ['null', null],
  ['array', []],
  ['string', 'x'],
  ['empty', {}],
  ['valid', { maxFiles: 10, maxNameLength: 20, previewMinutes: 5 }],
  ['edges', Object.fromEntries(Object.entries(SITES_LIMITS).flatMap(([k, r]) => [[k, r.min]]))],
  ['upper edges', Object.fromEntries(Object.entries(SITES_LIMITS).map(([k, r]) => [k, r.max]))],
  ['wrong types', { maxFiles: '10', maxSitesPerAuthor: null, maxTotalBytes: true, maxPathLength: [], previewMinutes: {} }],
  ['non integer', { maxFiles: 1.5, maxNameLength: NaN, maxTitleLength: Infinity }],
  ['below min', { maxFiles: 0, maxNameLength: 2, maxTitleLength: 9, previewMinutes: 4, maxUploadBytes: 99_999 }],
  ['above max', { maxFiles: 501, maxNameLength: 64, maxSitesPerAuthor: 201, maxUploadBytes: 7_000_001, maxTotalBytes: 30_000_001 }],
  ['file over total', { maxFileBytes: 5_000_000, maxTotalBytes: 1_000_000 }],
  ['file over total, both set', { maxFileBytes: 9_000_000, maxTotalBytes: 8_000_000 }],
  ['total lowered below default file', { maxTotalBytes: 100_000 }],
  ['file above total with invalid total', { maxFileBytes: 20_000_000, maxTotalBytes: 50 }],
  ['unknown keys', { nope: 1, maxFiles: 7 }],
  ['enabled wrong', { enabled: 'yes', maxFiles: 7 }],
]
for (const [label, value] of cases) {
  const fn = readSitesConfig(value)
  assert.deepEqual(web(value), fn, `parity: ${label}`)
  assert.ok(fn.maxFileBytes <= fn.maxTotalBytes, `cross-field holds: ${label}`)
  for (const [key, { min, max }] of Object.entries(SITES_RANGES)) {
    assert.ok(Number.isInteger(fn[key]) && fn[key] >= min && fn[key] <= max, `${label}: ${key} in range`)
  }
}

// Specific outcomes.
assert.equal(readSitesConfig({ maxFiles: 10 }).maxFiles, 10)
assert.equal(readSitesConfig({ maxFiles: 0 }).maxFiles, 200)
assert.equal(readSitesConfig({ maxFileBytes: 5_000_000, maxTotalBytes: 1_000_000 }).maxFileBytes, 1_000_000)
assert.equal(sanitizeSitesConfig({ enabled: false }, example).enabled, false)
assert.equal(sanitizeSitesConfig({ enabled: 'no' }, example).enabled, true)
const warnings = []
sanitizeSitesConfig({ maxFiles: 'x', maxFileBytes: 9e6, maxTotalBytes: 1e6 }, example, (m) => warnings.push(m))
assert.equal(warnings.length, 2)

// Config file lists agree and the new file is listed.
assert.equal(configFiles.SITES_CONFIG_FILE, 'sites-config.json')
assert.equal(cms.SITES_CONFIG_FILE, 'sites-config.json')
assert.deepEqual([...configFiles.CONFIG_FILES], [...cms.CONFIG_FILES], 'CONFIG_FILES mirrored')

console.log(`sites config: ${cases.length} parity cases ok`)
