// The site's function mapping and the grouped functions must list the same operations, and every
// operation the site calls must be served. Run by scripts/check-scripts.sh.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const words = (text) => (text.replace(/\/\/.*$/gm, '').match(/\w+/g) ?? []).sort()

const site = Object.fromEntries(
  [...read('src/lib/functionGroups.ts').matchAll(/^\s*(\w+)\s*:\s*\[([^\]]*)\]/gm)].map((m) => [m[1], words(m[2])]),
)
const server = Object.fromEntries(
  [...read('functions/src/groups.ts').matchAll(/^export\s+const\s+(\w+)\s*=\s*group\(\s*\{([^}]*)\}\s*\)/gm)].map((m) => [m[1], words(m[2])]),
)
assert.deepEqual(Object.keys(site).sort(), ['admin', 'core', 'resumes'])
assert.deepEqual(site, server, 'src/lib/functionGroups.ts and functions/src/groups.ts differ')

const served = new Set([...Object.values(site).flat(), 'blog'])
for (const file of readdirSync(new URL('../src/middleware/', import.meta.url), { recursive: true })) {
  if (!file.endsWith('.ts')) continue
  for (const [, name] of read(`src/middleware/${file}`).matchAll(/callCloudFunction(?:<[^()]*>)?\(\s*['"`](\w+)['"`]/g)) {
    assert.ok(served.has(name), `${file} calls '${name}', which no group serves`)
  }
}
console.log('[result]   function groups match and serve every call')
